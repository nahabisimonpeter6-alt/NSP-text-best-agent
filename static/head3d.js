/* NSP 3D head (three.js).
   Loads any .glb avatar that has ARKit-style face blendshapes (Ready Player Me,
   Avaturn, Character Creator, MetaHuman export, "Face Cap", Blender/MPFB ...) and
   drives it from the SAME animation state as the drawn face: expressions, blinking,
   gaze, head movement and phoneme lip-sync. Oculus visemes are used when present.
   Everything is bundled locally (static/vendor), so it works offline. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const norm = (n) => n.replace(/_L$/, 'Left').replace(/_R$/, 'Right').replace(/_/g, '').toLowerCase();

/* our phoneme classes -> Oculus viseme names */
const OCULUS = { a: 'aa', e: 'E', i: 'I', o: 'O', u: 'U', w: 'U', schwa: 'aa', m: 'PP', f: 'FF', th: 'TH', s: 'SS',
                 t: 'DD', l: 'nn', k: 'kk', r: 'RR', sh: 'CH', ch: 'CH', h: 'aa' };

class Head3D {
  constructor(canvas, avatar) {
    this.canvas = canvas; this.avatar = avatar; this.ready = false; this.model = null; this.info = {};
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(20, 1, 0.01, 50);
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    const key = new THREE.DirectionalLight(0xfff0e0, 2.1); key.position.set(0.8, 1.2, 2.2);
    const fill = new THREE.DirectionalLight(0xbfd4ff, 0.7); fill.position.set(-1.5, 0.3, 1.2);
    const rim = new THREE.DirectionalLight(0xd8ecff, 1.1); rim.position.set(-0.4, 1.0, -2);
    this.scene.add(key, fill, rim);
    this.pivot = new THREE.Group(); this.scene.add(this.pivot);
    const ktx = new KTX2Loader().setTranscoderPath('/static/vendor/addons/libs/basis/').detectSupport(this.renderer);
    this.loader = new GLTFLoader().setKTX2Loader(ktx).setMeshoptDecoder(MeshoptDecoder);
    this._size = [0, 0]; this._skinV = null; this._hidden = { hair: false, glasses: false };
  }

  async setModel(url) {
    this.ready = false;
    if (this.model) { this.pivot.remove(this.model); this.model.traverse((o) => { if (o.geometry) o.geometry.dispose(); }); this.model = null; }
    this.pivot.position.set(0, 0, 0); this.pivot.rotation.set(0, 0, 0);
    const gltf = await this.loader.loadAsync(url);
    const m = gltf.scene; this.pivot.add(m); this.model = m; m.updateMatrixWorld(true);

    // morph targets, by normalised name
    this.meshes = [];
    let hasVis = false, hasArkit = false;
    m.traverse((o) => {
      if (o.isMesh && o.morphTargetDictionary && o.morphTargetInfluences) {
        const map = {}; for (const [k, i] of Object.entries(o.morphTargetDictionary)) { map[norm(k)] = i; if (/^viseme/i.test(k)) hasVis = true; if (/^jawopen$/i.test(k)) hasArkit = true; }
        this.meshes.push({ mesh: o, map });
      }
    });
    if (!hasArkit) throw new Error('This avatar has no ARKit face blendshapes (jawOpen etc.).');

    this.hasVis = hasVis;
    this.head = m.getObjectByName('Head'); this.neck = m.getObjectByName('Neck');
    this.hasBody = !!this.head;                                          // full-body rig (Ready Player Me...) vs head-only
    this.eyeL = m.getObjectByName('eyeLeft'); this.eyeR = m.getObjectByName('eyeRight');
    this.eyeBoneL = m.getObjectByName('LeftEye'); this.eyeBoneR = m.getObjectByName('RightEye');
    if (this.head) { this.head0 = this.head.quaternion.clone(); }
    if (this.neck) { this.neck0 = this.neck.quaternion.clone(); }

    // framing: where the head is and how tall it is (world units)
    if (this.hasBody) {
      const p = new THREE.Vector3(); this.head.getWorldPosition(p);
      const top = m.getObjectByName('HeadTop_End'); const t = new THREE.Vector3();
      if (top) top.getWorldPosition(t); else t.copy(p).add(new THREE.Vector3(0, 0.2, 0));
      const h = (t.y - p.y);
      this.frame = { center: new THREE.Vector3(p.x, p.y + h * 0.18, p.z), height: h * 1.55 };
    } else {
      const box = new THREE.Box3().setFromObject(m), c = box.getCenter(new THREE.Vector3()), s = box.getSize(new THREE.Vector3());
      // centre the model on the pivot so the whole head rotates around its middle
      m.position.sub(c); this.frame = { center: new THREE.Vector3(0, 0, 0), height: s.y };
    }

    // skin / hair / glasses
    this.skinMats = []; this.hairMeshes = []; this.glassMeshes = [];
    m.traverse((o) => {
      if (!o.isMesh) return;
      const nm = (o.name + ' ' + (o.material && o.material.name || '')).toLowerCase();
      if (/hair|brow|lash/.test(nm) && /hair/.test(nm)) this.hairMeshes.push(o);
      if (/glass/.test(nm)) this.glassMeshes.push(o);
      if (o.material && /skin|lambert5|head/.test((o.material.name || '').toLowerCase()) && !/hair|glass|eye|teeth/.test(nm)) this.skinMats.push(o.material);
      if (o.material) { o.material.envMapIntensity = 0.7; }
    });
    this.skinMats.forEach((mt) => { mt.userData.base = mt.color.clone(); });
    this._skinV = null;
    this.info = { hasHair: this.hairMeshes.length > 0, hasGlasses: this.glassMeshes.length > 0, hasBody: this.hasBody, visemes: hasVis };
    window.dispatchEvent(new CustomEvent('nsp:3d-info', { detail: this.info }));
    this.ready = true;
    return this.info;
  }

  setVisible(kind, on) {
    this._hidden[kind] = !on;
    (kind === 'hair' ? this.hairMeshes : this.glassMeshes || []).forEach((o) => { o.visible = on; });
  }

  /* ---- called every frame by Avatar._draw ---- */
  render(a, layout) {
    this._fit(layout);
    this._skin(a);
    this._pose(a);
    this._face(a);
    this.renderer.render(this.scene, this.camera);
  }

  _fit(L) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = this.canvas.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
    if (W !== this._size[0] || H !== this._size[1]) { this.renderer.setPixelRatio(1); this.renderer.setSize(W, H, false); this._size = [W, H]; }
    // keep the head exactly where the drawn head sits (same scale + position)
    const s = Math.min(W / 600, H / 790), headPx = 312 * s;
    const px = W / 2, py = H / 2 + 6 * s + (362 - 395) * s;
    const fov = this.camera.fov, d = (this.frame.height * H) / (headPx * 2 * Math.tan(THREE.MathUtils.degToRad(fov / 2)));
    this.camera.aspect = W / H;
    this.camera.position.set(this.frame.center.x, this.frame.center.y, this.frame.center.z + d);
    this.camera.lookAt(this.frame.center);
    this.camera.setViewOffset(W, H, -(px - W / 2), -(py - H / 2), W, H);
    this.camera.updateProjectionMatrix();
  }

  _skin(a) {
    if (this._skinV === a.skinV || !this.skinMats) return;
    this._skinV = a.skinV; const k = (a.skinV ?? 12) / 100;
    const f = new THREE.Color().setRGB(1 - 0.42 * k, 1 - 0.58 * k, 1 - 0.68 * k);
    this.skinMats.forEach((mt) => {
      mt.color.copy(mt.userData.base).multiply(f);
      if (!this.hasBody) { mt.color.setRGB(1.5 * f.r, 0.9 * f.g, 0.68 * f.b); }   // head-only model has a grey base texture: warm it up to a skin tone
    });
  }

  _pose(a) {
    const po = a.pose, p = a.p, t = a.t;
    const yaw = po.yaw * 0.5, pitch = (po.pitch + p.hp) * 0.38 + a.nodKick * 0.05, roll = -(po.tilt + p.ht + Math.sin(t * 0.4) * 0.01);
    const breath = Math.sin(t * 1.3) * 0.0016;
    if (this.hasBody) {
      const D = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * 0.6, yaw * 0.6, roll * 0.6, 'YXZ'));
      const Dn = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * 0.4, yaw * 0.4, roll * 0.4, 'YXZ'));
      const apply = (bone, q0, delta) => {
        bone.parent.updateWorldMatrix(true, false);
        const P = new THREE.Quaternion(); bone.parent.getWorldQuaternion(P);
        bone.quaternion.copy(P.clone().invert().multiply(delta).multiply(P).multiply(q0));
      };
      if (this.neck) apply(this.neck, this.neck0, Dn);
      apply(this.head, this.head0, D);
      this.pivot.position.y = breath;
    } else {
      this.pivot.rotation.set(pitch, yaw, roll, 'YXZ');
      this.pivot.position.y = breath;
    }
  }

  _face(a) {
    const p = a.p, v = a.v, W = {};
    const sm = (p.smL + p.smR) / 2, smile = Math.max(0, sm), frown = Math.max(0, -sm);
    const set = (k, val) => { W[k] = clamp01(val); };
    const lr = (k, l, r) => { W[k + 'left'] = clamp01(l); W[k + 'right'] = clamp01(r); };

    // brows
    const flash = a.flash;
    set('browinnerup', p.bi * 1.0 + (p.rl + p.rr) * 0.2 + flash * 0.4);
    lr('browouterup', p.rl * 0.8 + flash * 0.5 - Math.max(0, p.bo) * 0.0, p.rr * 0.8 + flash * 0.5);
    const down = p.fw * 0.9 + Math.max(0, p.bo) * 0.4;
    lr('browdown', down, down);
    // eyes
    const droop = Math.max(0, 1 - p.eye) * 0.55;
    const bl = Math.max(a.blink, droop);
    lr('eyeblink', bl, bl);
    const wide = Math.max(0, p.eye - 1) * 1.7;
    lr('eyewide', wide, wide);
    const sq = smile * 0.35 + Math.max(0, p.sad - 0.6) * 0.1;
    lr('eyesquint', sq, sq);
    // gaze (morph-based; head-only models also rotate their eyeball nodes below)
    const gx = a.gaze.x * 1.25 + a.pose.yaw * -0.0, gy = a.gaze.y * 1.1;
    lr('eyelookout', Math.max(0, gx), Math.max(0, -gx));      // screen-right = character's left eye looks out, right eye looks in
    lr('eyelookin', Math.max(0, -gx), Math.max(0, gx));
    lr('eyelookup', Math.max(0, -gy), Math.max(0, -gy));
    lr('eyelookdown', Math.max(0, gy), Math.max(0, gy));
    // cheeks / nose
    lr('cheeksquint', smile * 0.7, smile * 0.7);
    lr('mouthdimple', smile * 0.35, smile * 0.35);
    // smile / frown with asymmetry
    lr('mouthsmile', Math.max(0, p.smL) * 1.05 + v.w * 0.15, Math.max(0, p.smR) * 1.05 + v.w * 0.15);
    lr('mouthfrown', Math.max(0, -p.smL) * 1.0, Math.max(0, -p.smR) * 1.0);
    set('mouthshruglower', p.sad * 0.4 + frown * 0.2);
    // mouth shapes
    const amp = a.amp ?? 1;
    if (this.hasVis && a.vw) {
      // authored visemes carry the lip shapes; keep only a little of the generic jaw
      for (const [id, w] of Object.entries(a.vw)) W['viseme' + id.toLowerCase()] = clamp01(w);
      set('jawopen', Math.max(0, v.o - 0.55 * (a.vwSum ?? 0)) * 0.25 + p.mo * 0.5);
      set('mouthclose', 0);
    } else {
      set('jawopen', v.o * 0.8);
      set('mouthfunnel', v.r * 0.85);
      set('mouthpucker', v.r * 0.55);
      lr('mouthstretch', v.w * 0.5, v.w * 0.5);
      lr('mouthpress', v.p * 0.8, v.p * 0.8);
      set('mouthclose', v.p * 0.7 + (v.o < 0.05 ? 0.15 : 0));
      set('mouthrolllower', v.b * 0.7 + v.p * 0.25);
      set('mouthrollupper', v.p * 0.2);
      lr('mouthupperup', v.b * 0.5, v.b * 0.5);
      lr('mouthlowerdown', v.o * 0.35, v.o * 0.35);
      set('tongueout', v.t * 0.3);
    }
    for (const { mesh, map } of this.meshes) {
      const inf = mesh.morphTargetInfluences;
      for (const k in map) inf[map[k]] = W[k] || 0;
    }
    // head-only models: also turn the eyeballs
    if (this.eyeL && this.eyeR) {
      const ey = a.gaze.x * 0.42, ex = a.gaze.y * 0.3;
      this.eyeL.rotation.set(ex, ey, 0); this.eyeR.rotation.set(ex, ey, 0);
    }
  }
}

/* ------------------------- boot ------------------------- */
async function boot() {
  const avatar = window.nspAvatar, canvas = document.getElementById('head3d');
  if (!avatar || !canvas) return;
  let head;
  try { head = new Head3D(canvas, avatar); }
  catch (e) { console.warn('3D head unavailable (WebGL?), using the drawn face.', e); return; }
  window.nspHead3D = head;

  let list = { models: [], default: null };
  try { list = await (await fetch('/api/avatars')).json(); } catch { /* offline server? */ }
  const saved = (() => { try { return JSON.parse(localStorage.getItem('nsp.model')); } catch { return null; } })();

  async function use(name) {
    if (!name || name === 'drawn') { avatar.detach3D(); window.dispatchEvent(new CustomEvent('nsp:3d-info', { detail: { off: true } })); return; }
    const m = list.models.find((x) => x.name === name);
    if (!m) { avatar.detach3D(); return; }
    try { await head.setModel(m.url); avatar.attach3D(head); }
    catch (e) { console.warn('Could not load 3D avatar, using the drawn face:', e); avatar.detach3D(); window.dispatchEvent(new CustomEvent('nsp:3d-info', { detail: { off: true, error: String(e.message || e) } })); }
  }
  window.addEventListener('nsp:model', (e) => use(e.detail));
  window.addEventListener('nsp:3d-toggle', (e) => { if (e.detail.hair !== undefined) head.setVisible('hair', e.detail.hair); if (e.detail.glasses !== undefined) head.setVisible('glasses', e.detail.glasses); });
  await use(saved || list.default);
}
boot();
