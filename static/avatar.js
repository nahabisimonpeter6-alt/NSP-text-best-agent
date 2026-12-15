/* NSP avatar v0.3 - android bust with viseme lip-sync and a fuller expression system.
   API:
     avatar.setState('idle'|'listening'|'thinking'|'speaking')
     avatar.setEmotion(name)         neutral|warm|amused|sad|concerned|empathetic|curious|surprised
     avatar.beginSpeech(text, rate)  start lip-sync for the text about to be spoken
     avatar.syncWord(charIndex)      call from utterance.onboundary to stay in sync
     avatar.endSpeech()
     avatar.pulse(strength)          extra emphasis
     avatar.setSkin(0..100) / setLook({hair,studio,shell})
     avatar.preview(emotion|null) / previewViseme(name|null)
*/
const PRESETS = {
  neutral:    { bi: 0,   bo: 0,    fw: 0,   smL: 0.05, smR: 0.05, eye: 1.0,  rl: 0,   rr: 0,   sad: 0,   ht: 0,     hp: 0,     mo: 0,    mr: 0 },
  warm:       { bi: 0.2, bo: -0.15,fw: 0,   smL: 0.9,  smR: 0.9,  eye: 0.88, rl: 0.1, rr: 0.1, sad: 0,   ht: 0.05,  hp: -0.03, mo: 0,    mr: 0 },
  amused:     { bi: 0.1, bo: -0.1, fw: 0,   smL: 0.35, smR: 1.0,  eye: 0.9,  rl: 0,   rr: 0.5, sad: 0,   ht: -0.06, hp: -0.02, mo: 0,    mr: 0 },
  sad:        { bi: 1.3, bo: 0.9,  fw: 0,   smL: -1.0, smR: -1.0, eye: 0.7,  rl: 0,   rr: 0,   sad: 1.2, ht: 0.07,  hp: 0.28,  mo: 0,    mr: 0 },
  concerned:  { bi: 1.0, bo: 0.1,  fw: 0.55,smL: -0.5, smR: -0.5, eye: 1.0,  rl: 0,   rr: 0,   sad: 0.45,ht: 0.05,  hp: 0.08,  mo: 0,    mr: 0 },
  empathetic: { bi: 0.9, bo: 0.35, fw: 0,   smL: 0.2,  smR: 0.2,  eye: 0.86, rl: 0,   rr: 0,   sad: 0.55,ht: 0.09,  hp: 0.06,  mo: 0,    mr: 0 },
  curious:    { bi: 0.25,bo: 0,    fw: 0,   smL: 0.1,  smR: 0.15, eye: 1.08, rl: 0,   rr: 1.2, sad: 0,   ht: -0.08, hp: -0.02, mo: 0,    mr: 0 },
  surprised:  { bi: 0,   bo: -0.2, fw: 0,   smL: 0,    smR: 0,    eye: 1.42, rl: 1.3, rr: 1.3, sad: 0,   ht: 0,     hp: -0.1,  mo: 0.5,  mr: 0.7 },
  attentive:  { bi: 0.35,bo: 0,    fw: 0,   smL: 0.2,  smR: 0.2,  eye: 1.04, rl: 0.3, rr: 0.3, sad: 0,   ht: 0.04,  hp: 0.02,  mo: 0,    mr: 0 },
  thinking:   { bi: 0.4, bo: 0,    fw: 0.2, smL: -0.1, smR: -0.1, eye: 0.93, rl: 0,   rr: 0.8, sad: 0,   ht: -0.03, hp: -0.1,  mo: 0,    mr: 0 },
};

/* ---- viseme table: o=jaw open, w=lip spread, r=rounding, p=lips pressed, b=lip bite (f/v), t=tongue ---- */
const VIS = {
  a: { o: 0.95, w: 0.25 }, e: { o: 0.55, w: 0.8 }, i: { o: 0.3, w: 1.0 }, o: { o: 0.72, r: 0.9 },
  u: { o: 0.3, r: 1.0 }, y: { o: 0.3, w: 0.8 }, w: { o: 0.3, r: 1.0 }, q: { o: 0.3, r: 0.9 },
  m: { p: 1 }, b: { p: 1 }, p: { p: 1 },
  f: { b: 1, o: 0.12 }, v: { b: 1, o: 0.12 },
  l: { o: 0.3, w: 0.3, t: 1 }, t: { o: 0.22, w: 0.3, t: 0.8 }, d: { o: 0.22, w: 0.3, t: 0.8 }, n: { o: 0.2, w: 0.3, t: 0.7 },
  s: { o: 0.1, w: 0.6 }, z: { o: 0.1, w: 0.6 }, c: { o: 0.22, w: 0.4 }, k: { o: 0.25, w: 0.3 }, g: { o: 0.25, w: 0.3 }, x: { o: 0.2, w: 0.4 },
  j: { o: 0.2, r: 0.5 }, r: { o: 0.25, r: 0.5 }, h: { o: 0.3 },
  schwa: { o: 0.4, w: 0.2 },
  th: { o: 0.22, w: 0.3, t: 1 }, sh: { o: 0.25, r: 0.6 }, ch: { o: 0.25, r: 0.6 },
};
const VOWELS = 'aeiouy';
/* phoneme class -> [Oculus viseme id, strength] (used by 3D heads that ship authored visemes) */
const OCULUS = { a: ['aa', 1], e: ['E', 0.9], i: ['I', 0.9], o: ['O', 1], u: ['U', 1], w: ['U', 0.8], schwa: ['aa', 0.35],
  m: ['PP', 1], f: ['FF', 1], th: ['TH', 1], s: ['SS', 0.85], t: ['DD', 0.75], l: ['nn', 0.75], k: ['kk', 0.8],
  r: ['RR', 0.8], sh: ['CH', 0.9], ch: ['CH', 0.9], h: ['aa', 0.25] };
const LETTER_KEY = { a: 'a', e: 'e', i: 'i', o: 'o', u: 'u', y: 'i', m: 'm', b: 'm', p: 'm', f: 'f', v: 'f', w: 'w', q: 'w',
  l: 'l', t: 't', d: 't', n: 't', s: 's', z: 's', c: 'k', k: 'k', g: 'k', x: 'k', j: 'ch', r: 'r', h: 'h' };

class Avatar {
  constructor(canvas) {
    this.c = canvas; this.ctx = canvas.getContext('2d');
    this.state = 'idle'; this.emotion = 'neutral'; this.forced = null; this.forcedVis = null;
    this.t = 0; this.energy = 0; this.blink = 0; this.nextBlink = 1.5; this.flash = 0; this.nodKick = 0;
    this.gaze = { x: 0, y: 0, tx: 0, ty: 0, next: 1 };
    this.pose = { yaw: 0, pitch: 0, tilt: 0, ty: 0, tp: 0, tt: 0, next: 2 };
    this.p = { ...PRESETS.neutral };
    this.v = { o: 0, w: 0, r: 0, p: 0, b: 0, t: 0 };
    this.sched = null;
    this.vw = { aa: 0, E: 0, I: 0, O: 0, U: 0, PP: 0, FF: 0, TH: 0, DD: 0, nn: 0, kk: 0, RR: 0, CH: 0, SS: 0 };
    this.vwSum = 0; this.amp = 1; this.skinV = 12;
    this.head3d = null; this.use3D = true;
    this.look = { hair: false, studio: true, shell: true };
    this.setSkin(12);
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    this.freckles = [];
    for (let i = 0; i < 46; i++) {
      const nose = i < 12, sx = rnd() < 0.5 ? -1 : 1;
      this.freckles.push(nose
        ? { x: (rnd() - 0.5) * 38, y: -6 + rnd() * 34, r: 0.8 + rnd() * 1.1, a: 0.2 + rnd() * 0.2 }
        : { x: sx * (26 + rnd() * 62), y: 4 + rnd() * 52, r: 0.7 + rnd() * 1.5, a: 0.18 + rnd() * 0.28 });
    }
    this.moles = [{ x: -78, y: 26, r: 2.6 }, { x: 70, y: 2, r: 2.2 }, { x: 56, y: 40, r: 1.9 }, { x: -52, y: 52, r: 1.8 }];
    this.bricks = []; seed = 11;
    for (let r = 0; r < 14; r++) for (let k = 0; k < 14; k++) this.bricks.push(rnd() * 0.12);
    this._resize(); window.addEventListener('resize', () => this._resize());
    this.last = performance.now(); requestAnimationFrame((n) => this._loop(n));
  }

  setState(s) { this.state = s; }
  attach3D(h) { this.head3d = h; }
  detach3D() { this.head3d = null; const c = document.getElementById('head3d'); if (c) c.style.visibility = 'hidden'; }
  setEmotion(e) { if (PRESETS[e]) this.emotion = e; }
  preview(e) { this.forced = e && PRESETS[e] ? e : null; }
  previewViseme(n) { this.forcedVis = n && (VIS[n] || n === 'rest') ? n : null; }
  setLook(o) { Object.assign(this.look, o); }
  pulse(s = 1) { this.energy = Math.min(1.2, this.energy + 0.5 * s); }

  /* ---------- lip-sync ---------- */
  /* o = { phonemes:[[ipa,seconds],...] (from Piper), dur, clock:()=>seconds, level:()=>0..1 } */
  beginSpeech(text, rate = 1, o = {}) {
    let items, end;
    if (o.phonemes && o.phonemes.length) {
      ({ items, end } = Avatar.phonemeTimeline(o.phonemes));
    } else {
      items = []; const cps = 14.5 * Math.max(0.5, rate); let t = 0;
      const low = text.toLowerCase();
      for (let i = 0; i < low.length; i++) {
        const ch = low[i], two = low.substr(i, 2);
        if (two === 'th' || two === 'sh' || two === 'ch') {
          const d = 0.9 / cps; items.push({ i, t0: t, t1: t + d, v: VIS[two], k: two }); t += d; i++; continue;
        }
        if (ch >= 'a' && ch <= 'z') {
          const vow = VOWELS.includes(ch), d = (vow ? 1.4 : 0.8) / cps;
          items.push({ i, t0: t, t1: t + d, v: VIS[ch] || { o: 0.2 }, k: LETTER_KEY[ch] }); t += d;
        } else if (ch === ' ') { const d = 0.55 / cps; items.push({ i, t0: t, t1: t + d, v: null }); t += d; }
        else if (',;:'.includes(ch)) { items.push({ i, t0: t, t1: t + 0.24, v: null }); t += 0.24; }
        else if ('.!?'.includes(ch)) { items.push({ i, t0: t, t1: t + 0.4, v: null }); t += 0.4; }
      }
      end = t;
      if (o.dur && end > 0) { const k = o.dur / end; items.forEach((x) => { x.t0 *= k; x.t1 *= k; }); end = o.dur; }
    }
    this.sched = { items, start: this.t, end, clock: o.clock || null, level: o.level || null, idx: 0, last: null };
  }
  syncWord(ci) {
    this.pulse(0.8);
    if (Math.random() < 0.35) this.flash = Math.min(1, this.flash + 0.7);   // brow flash on emphasis
    if (Math.random() < 0.3) this.nodKick = 1;
    if (!this.sched || this.sched.clock) return;          // audio-clock sync needs no word events
    const it = this.sched.items.find((x) => x.i >= ci);
    if (it) this.sched.start = this.t - it.t0;
  }
  endSpeech() { this.sched = null; this.nextBlink = Math.min(this.nextBlink, 0.25); }

  setSkin(v) {
    this.skinV = v;
    const k = v / 100, mix = (a, b) => Math.round(a + (b - a) * k);
    this.skin = {
      light: `rgb(${mix(238, 182)},${mix(206, 128)},${mix(184, 96)})`,
      mid: `rgb(${mix(220, 150)},${mix(180, 98)},${mix(158, 72)})`,
      dark: `rgb(${mix(186, 108)},${mix(140, 68)},${mix(122, 50)})`,
      lip: `rgb(${mix(178, 118)},${mix(104, 60)},${mix(112, 66)})`,
      lipHi: `rgb(${mix(204, 140)},${mix(130, 78)},${mix(136, 84)})`,
    };
  }
  _resize() {
    const dpr = window.devicePixelRatio || 1, r = this.c.getBoundingClientRect();
    this.c.width = Math.max(1, r.width * dpr); this.c.height = Math.max(1, r.height * dpr);
  }
  _loop(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000); this.last = now; this.t += dt;
    this._update(dt); this._draw(); requestAnimationFrame((n) => this._loop(n));
  }
  _target() {
    if (this.forced) return this.forced;
    if (this.state === 'speaking') return this.emotion;
    if (this.state === 'listening' || this.state === 'looking') return 'attentive';
    if (this.state === 'thinking') return 'thinking';
    return 'neutral';
  }

  _update(dt) {
    const k = (r) => Math.min(1, dt * r);
    // blink
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this._bp === undefined) this._bp = 0;
    if (this._bp !== undefined) {
      this._bp += dt / 0.17; this.blink = Math.sin(Math.min(1, this._bp) * Math.PI);
      if (this._bp >= 1) { this._bp = undefined; this.blink = 0; this.nextBlink = 2 + Math.random() * 4.5; }
    }
    // expression blend
    const tg = PRESETS[this._target()];
    for (const key in tg) this.p[key] += (tg[key] - this.p[key]) * k(6);
    this.flash = Math.max(0, this.flash - dt * 2.6); this.nodKick = Math.max(0, this.nodKick - dt * 3);
    this.energy = Math.max(0, this.energy - dt * 3);

    // head pose
    const po = this.pose; po.next -= dt;
    const st = this.forced ? 'idle' : this.state;
    if (po.next <= 0) {
      po.next = 1.8 + Math.random() * 3;
      if (st === 'thinking') { po.ty = 0.5; po.tp = -0.45; po.tt = -0.03; }
      else if (st === 'looking') { po.ty = 0; po.tp = 0.06; po.tt = 0.03; }
      else if (st === 'listening') { po.ty = (Math.random() - 0.5) * 0.15; po.tp = 0.05; po.tt = 0.05 + (Math.random() - 0.5) * 0.03; }
      else if (st === 'speaking') { po.ty = (Math.random() - 0.5) * 0.4; po.tp = (Math.random() - 0.5) * 0.2; po.tt = (Math.random() - 0.5) * 0.07; }
      else { po.ty = (Math.random() - 0.5) * 0.6; po.tp = (Math.random() - 0.3) * 0.3; po.tt = (Math.random() - 0.5) * 0.05; }
    }
    po.yaw += (po.ty - po.yaw) * k(2.2); po.pitch += (po.tp - po.pitch) * k(2.2); po.tilt += (po.tt - po.tilt) * k(2.2);

    // gaze
    this.gaze.next -= dt;
    if (this.gaze.next <= 0) {
      this.gaze.next = 0.7 + Math.random() * 2;
      if (st === 'thinking') { this.gaze.tx = 0.6; this.gaze.ty = -0.8; }
      else if (st === 'looking') { this.gaze.tx = 0; this.gaze.ty = 0; }
      else if (st === 'listening' || st === 'speaking') { this.gaze.tx = (Math.random() - 0.5) * 0.25; this.gaze.ty = (Math.random() - 0.5) * 0.2; }
      else { this.gaze.tx = (Math.random() - 0.5) * 0.9; this.gaze.ty = (Math.random() - 0.5) * 0.5; }
    }
    if (this.p.sad > 0.6 && st !== 'thinking') this.gaze.ty = Math.max(this.gaze.ty, 0.25);   // sad eyes drift down
    this.gaze.x += (this.gaze.tx - this.gaze.x) * k(10); this.gaze.y += (this.gaze.ty - this.gaze.y) * k(10);

    // viseme target
    let tv = { o: 0, w: 0, r: 0, p: 0, b: 0, t: 0 }, tk = null, ampNow = 1;
    const speaking = this.state === 'speaking' || this.forcedVis;
    if (this.forcedVis) { Object.assign(tv, VIS[this.forcedVis] || {}); tk = this.forcedVis === 'rest' ? null : this.forcedVis; }
    else if (speaking && this.sched) {
      const S = this.sched, items = S.items;
      const pos = S.clock ? S.clock() + 0.02 : this.t - S.start;
      let i = S.idx || 0; if (i >= items.length || (items[i] && pos < items[i].t0)) i = 0;
      while (i < items.length && pos >= items[i].t1) i++;
      S.idx = i;
      const it = i < items.length && pos >= items[i].t0 ? items[i] : null;
      if (it !== S.last) {
        S.last = it;
        if (it && it.stress) { if (Math.random() < 0.4) this.flash = Math.min(1, this.flash + 0.6); if (Math.random() < 0.3) this.nodKick = 1; }
      }
      const v = it && it.v;
      if (v) Object.assign(tv, { o: v.o || 0, w: v.w || 0, r: v.r || 0, p: v.p || 0, b: v.b || 0, t: v.t || 0 });
      let amp = 0.85 + Math.min(0.35, this.energy * 0.3);
      if (S.level) amp = 0.55 + 0.9 * Math.min(1, S.level());   // jaw follows the real loudness
      if (it && it.stress) amp *= 1.12;
      tv.o *= amp; tk = it && it.k; ampNow = amp;
    } else if (speaking) { tv.o = 0.08 + 0.1 * (0.5 + 0.5 * Math.sin(this.t * 9)); }
    {
      const tgt = {}, o = tk && OCULUS[tk];
      if (o) tgt[o[0]] = o[1] * Math.max(0.35, Math.min(1, (ampNow - 0.3) / 0.9));
      let sum = 0;
      for (const id in this.vw) { this.vw[id] += ((tgt[id] || 0) - this.vw[id]) * k(32); sum += this.vw[id]; }
      this.vwSum = sum; this.amp = ampNow;
    }
    tv.o = Math.min(1, tv.o + this.p.mo);                 // surprise keeps the mouth open
    tv.r = Math.min(1, tv.r + this.p.mr);
    for (const key in tv) this.v[key] += (tv[key] - this.v[key]) * k(key === 'p' ? 40 : 32);
  }

  /* ---------------- drawing ---------------- */
  _draw() {
    const g = this.ctx, c = this.c;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
    const s = Math.min(c.width / 600, c.height / 790);
    g.translate(c.width / 2, c.height / 2 + 6 * s); g.scale(s, s); g.translate(-300, -395);
    this._bg();
    const breath = Math.sin(this.t * 1.3) * 2.5;
    const h3 = this.head3d && this.head3d.ready && this.use3D;
    const cv3 = document.getElementById('head3d');
    if (cv3) cv3.style.visibility = h3 ? 'visible' : 'hidden';
    if (h3) { if (!this.head3d.hasBody) this._bust(breath); }       // head-only 3D models sit on the drawn bust
    else { this._bust(breath); this._head(breath); }
    const v = g.createRadialGradient(300, 380, 260, 300, 380, 780);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(4,8,10,.55)');
    g.fillStyle = v; g.fillRect(-1000, -1000, 2600, 2800);
    if (h3) { try { this.head3d.render(this); } catch (e) { console.warn('3D render failed, using drawn face', e); this.head3d = null; } }
  }

  _bg() {
    const g = this.ctx;
    if (!this.look.studio) {
      const bgg = g.createRadialGradient(300, 200, 40, 300, 300, 700);
      bgg.addColorStop(0, '#1d2d31'); bgg.addColorStop(1, '#0b1214');
      g.fillStyle = bgg; g.fillRect(-1000, -1000, 2600, 2800); return;
    }
    g.fillStyle = '#74777a'; g.fillRect(-1000, -1000, 2600, 2800);
    g.save(); g.beginPath(); g.rect(330, -1000, 1400, 1430); g.clip();
    g.fillStyle = '#a8a69f'; g.fillRect(330, -1000, 1400, 1430);
    let i = 0;
    for (let r = 0; r < 24; r++) for (let k = -1; k < 12; k++) {
      const x = 330 + k * 92 + (r % 2 ? 46 : 0), y = 430 - r * 36;
      g.fillStyle = `rgba(255,255,255,${this.bricks[i++ % 196] * 0.8})`; g.fillRect(x, y, 90, 34);
      g.strokeStyle = 'rgba(40,40,40,.28)'; g.lineWidth = 2; g.strokeRect(x, y, 90, 34);
    }
    g.restore();
    g.fillStyle = '#d3d8de'; g.fillRect(-500, -300, 750, 650);
    g.fillStyle = '#3d4248'; g.fillRect(246, -300, 9, 650);
    g.strokeStyle = 'rgba(70,90,130,.35)'; g.lineWidth = 2;
    for (let r = 0; r < 7; r++) { g.beginPath(); g.moveTo(-20, 90 + r * 22); g.lineTo(170, 90 + r * 22); g.stroke(); }
    g.fillStyle = '#d9c75a'; g.fillRect(196, 60, 34, 34);
    g.strokeRect(-20, 250, 110, 60);
    g.fillStyle = '#14171b'; g.fillRect(-500, 330, 1400, 270);
    g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(-500, 330, 1400, 6);
    const lg = g.createRadialGradient(488, 410, 6, 488, 420, 52);
    lg.addColorStop(0, '#f0ecdc'); lg.addColorStop(1, '#b9b6a4');
    g.fillStyle = lg; g.beginPath(); g.arc(488, 420, 52, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#9aa0a8'; g.beginPath(); g.ellipse(500, 520, 70, 12, 0, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#8b9199'; g.lineWidth = 6; g.beginPath(); g.moveTo(520, 530); g.lineTo(540, 700); g.stroke();
    const dg = g.createLinearGradient(0, 590, 0, 800);
    dg.addColorStop(0, '#dfe3ea'); dg.addColorStop(1, '#aab2bf');
    g.fillStyle = dg; g.fillRect(-1000, 590, 2600, 400);
    g.fillStyle = 'rgba(10,20,40,.18)'; g.fillRect(-1000, 590, 2600, 10);
    g.fillStyle = 'rgba(8,14,20,.28)'; g.fillRect(-1000, -1000, 2600, 2800);
  }

  _bust(breath) {
    const g = this.ctx, sk = this.skin, b = breath;
    if (this.look.shell) {
      g.fillStyle = 'rgba(30,38,48,.55)';
      g.beginPath(); g.moveTo(130, 640); g.lineTo(300, 668 + b); g.lineTo(470, 640); g.lineTo(496, 738); g.lineTo(104, 738); g.closePath(); g.fill();
      const mg = g.createLinearGradient(235, 0, 365, 0);
      mg.addColorStop(0, '#59616d'); mg.addColorStop(0.45, '#b4bcc7'); mg.addColorStop(1, '#4e5560');
      g.fillStyle = mg; g.fillRect(232, 664 + b, 136, 74);
      g.strokeStyle = 'rgba(20,24,30,.6)'; g.lineWidth = 2;
      for (let y = 676; y < 736; y += 10) { g.beginPath(); g.moveTo(232, y + b); g.lineTo(368, y + b); g.stroke(); }
      g.fillStyle = '#cfd5dd'; g.fillRect(290, 656 + b, 20, 26);
      g.save(); g.translate(250, 732); g.rotate(-Math.PI / 2); g.fillStyle = 'rgba(235,240,246,.65)';
      g.font = '700 9px system-ui, sans-serif'; g.fillText('NSP  M-1', 0, 0); g.restore();
      const bg = g.createLinearGradient(0, 730, 0, 770);
      bg.addColorStop(0, '#c9ced6'); bg.addColorStop(1, '#6f7681');
      g.fillStyle = bg; g.beginPath(); g.ellipse(300, 750, 175, 17, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#e2e6ec'; g.beginPath(); g.ellipse(300, 743, 160, 10, 0, 0, Math.PI * 2); g.fill();
    }
    const ng = g.createLinearGradient(0, 450, 0, 600);
    ng.addColorStop(0, sk.dark); ng.addColorStop(0.5, sk.mid); ng.addColorStop(1, sk.mid);
    g.fillStyle = ng;
    g.beginPath(); g.moveTo(236, 430); g.lineTo(364, 430);
    g.bezierCurveTo(362, 510, 366, 548, 400, 582 + b);
    g.lineTo(200, 582 + b); g.bezierCurveTo(234, 548, 238, 510, 236, 430); g.fill();
    const cg = g.createLinearGradient(0, 570, 0, 670);
    cg.addColorStop(0, sk.mid); cg.addColorStop(1, sk.dark);
    g.fillStyle = cg;
    g.beginPath(); g.moveTo(112, 612 + b); g.bezierCurveTo(150, 592, 210, 584, 240, 572 + b);
    g.lineTo(360, 572 + b); g.bezierCurveTo(390, 584, 450, 592, 488, 612 + b);
    g.lineTo(300, 668 + b); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(90,50,40,.22)'; g.lineWidth = 3; g.lineCap = 'round';
    for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(300 + sx * 24, 596 + b); g.quadraticCurveTo(300 + sx * 90, 588 + b, 300 + sx * 150, 606 + b); g.stroke(); }
    const sh = g.createRadialGradient(300, 585 + b, 4, 300, 585 + b, 60);
    sh.addColorStop(0, 'rgba(70,30,25,.22)'); sh.addColorStop(1, 'rgba(70,30,25,0)');
    g.fillStyle = sh; g.fillRect(230, 540, 140, 100);
    if (this.look.shell) {
      g.beginPath(); g.moveTo(112, 612 + b); g.bezierCurveTo(150, 592, 210, 584, 240, 572 + b);
      g.lineTo(300, 668 + b); g.lineTo(360, 572 + b); g.bezierCurveTo(390, 584, 450, 592, 488, 612 + b);
      g.lineTo(500, 740); g.lineTo(100, 740); g.closePath();
      const sg = g.createLinearGradient(100, 600, 500, 740);
      sg.addColorStop(0, 'rgba(225,238,250,.20)'); sg.addColorStop(0.5, 'rgba(200,220,240,.08)'); sg.addColorStop(1, 'rgba(235,245,255,.22)');
      g.fillStyle = sg; g.fill();
      g.strokeStyle = 'rgba(255,255,255,.45)'; g.lineWidth = 2; g.stroke();
      g.fillStyle = 'rgba(255,255,255,.13)';
      g.beginPath(); g.moveTo(420, 640); g.lineTo(450, 640); g.lineTo(474, 738); g.lineTo(440, 738); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(130, 650); g.lineTo(146, 650); g.lineTo(120, 738); g.lineTo(108, 738); g.closePath(); g.fill();
    }
  }

  _head(breath) {
    const g = this.ctx, sk = this.skin, po = this.pose, p = this.p;
    const smile = (p.smL + p.smR) / 2;
    const tilt = po.tilt + p.ht, pitch = po.pitch + p.hp;
    g.save();
    const nod = (this.state === 'speaking' ? Math.sin(this.t * 3.1) * 1.4 : Math.sin(this.t * 0.8)) + this.nodKick * 4;
    g.translate(300 + po.yaw * 12 + Math.sin(this.t * 0.55) * 3, 362 + nod + breath * 0.4 + pitch * 8);
    g.rotate(tilt + Math.sin(this.t * 0.4) * 0.01);
    g.scale(1.08, 0.96);

    if (this.look.hair) { g.fillStyle = '#2a1d17'; g.beginPath(); g.ellipse(0, -25, 148, 182, 0, 0, Math.PI * 2); g.fill(); }

    for (const sx of [-1, 1]) {
      const ex = sx * 122 + po.yaw * 16;
      const ew = 15 + (sx * po.yaw > 0 ? -po.yaw * 4 : Math.abs(po.yaw) * 5);
      const eg = g.createLinearGradient(ex - 10, 0, ex + 10, 0);
      eg.addColorStop(0, sk.dark); eg.addColorStop(1, sk.mid);
      g.fillStyle = eg; g.beginPath(); g.ellipse(ex, 16, Math.max(8, ew), 28, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(150,70,60,.25)'; g.beginPath(); g.ellipse(ex, 18, Math.max(4, ew * 0.45), 16, 0, 0, Math.PI * 2); g.fill();
    }

    // jaw drop: lower face stretches slightly with mouth opening
    const jaw = this.v.o * 7;
    const face = () => {
      g.beginPath(); g.moveTo(0, -158);
      g.bezierCurveTo(96, -158, 126, -80, 122, -8);
      g.bezierCurveTo(118, 66, 80, 148 + jaw * 0.5, 0, 164 + jaw);
      g.bezierCurveTo(-80, 148 + jaw * 0.5, -118, 66, -122, -8);
      g.bezierCurveTo(-126, -80, -96, -158, 0, -158); g.closePath();
    };
    const fg = g.createRadialGradient(-20 + po.yaw * 20, -45, 20, 0, 10, 190);
    fg.addColorStop(0, sk.light); fg.addColorStop(0.62, sk.mid); fg.addColorStop(1, sk.dark);
    g.fillStyle = fg; face(); g.fill();

    g.save(); face(); g.clip();
    const js = g.createLinearGradient(0, 70, 0, 170);
    js.addColorStop(0, 'rgba(0,0,0,0)'); js.addColorStop(1, 'rgba(60,25,15,.30)');
    g.fillStyle = js; g.fillRect(-140, 60, 280, 130);
    for (const sx of [-1, 1]) {
      const tg = g.createLinearGradient(sx * 130, 0, sx * 90, 0);
      tg.addColorStop(0, 'rgba(70,30,20,.30)'); tg.addColorStop(1, 'rgba(70,30,20,0)');
      g.fillStyle = tg; g.fillRect(sx > 0 ? 80 : -135, -100, 55, 200);
    }
    const hg = g.createRadialGradient(po.yaw * 10, -92, 5, 0, -92, 70);
    hg.addColorStop(0, 'rgba(255,255,255,.16)'); hg.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hg; g.fillRect(-90, -170, 180, 150);

    g.save(); g.translate(po.yaw * 20, pitch * 12);
    // cheeks: blush grows and lifts with a smile
    const lift = Math.max(0, smile) * 8;
    for (const sx of [-1, 1]) {
      const cg = g.createRadialGradient(sx * 66, 50 - lift, 4, sx * 66, 50 - lift, 44);
      cg.addColorStop(0, `rgba(205,100,95,${0.22 + Math.max(0, smile) * 0.2})`); cg.addColorStop(1, 'rgba(205,100,95,0)');
      g.fillStyle = cg; g.fillRect(sx * 66 - 50, -10, 100, 110);
    }
    g.fillStyle = '#6e4030';
    for (const f of this.freckles) { g.globalAlpha = f.a * 0.6; g.beginPath(); g.arc(f.x, f.y - lift * 0.4, f.r * 0.8, 0, Math.PI * 2); g.fill(); }
    g.globalAlpha = 0.4; g.fillStyle = '#3f2218';
    for (const m of this.moles) { g.beginPath(); g.arc(m.x, m.y, m.r, 0, Math.PI * 2); g.fill(); }
    g.globalAlpha = 1;
    // nasolabial folds (deepen with smile) and sad marionette lines
    const fold = Math.max(0, smile) * 0.18 + 0.025, sadL = Math.max(0, p.sad) * 0.11;
    g.lineCap = 'round'; g.lineWidth = 3;
    for (const sx of [-1, 1]) {
      g.strokeStyle = `rgba(110,50,40,${fold})`;
      g.beginPath(); g.moveTo(sx * 22, 44); g.quadraticCurveTo(sx * (40 + smile * 8), 70, sx * (36 + smile * 10), 96 - smile * 6); g.stroke();
      if (sadL > 0.02) {
        g.strokeStyle = `rgba(110,50,40,${sadL})`;
        g.beginPath(); g.moveTo(sx * 34, 108); g.quadraticCurveTo(sx * 38, 126, sx * 30, 140); g.stroke();
      }
    }
    g.restore();
    g.restore();

    if (!this.look.hair) this._cap(); else this._hair();

    g.save(); g.translate(po.yaw * 20, pitch * 12);
    this._brows(p);
    for (const sx of [-1, 1]) this._eye(sx * 49, -20, sx);
    this._nose(smile);
    this._mouth(0, 96);
    // chin shadow moves with the jaw
    g.fillStyle = 'rgba(90,40,30,.10)'; g.beginPath(); g.ellipse(0, 138 + jaw, 22, 9, 0, 0, Math.PI * 2); g.fill();
    g.restore();
    g.restore();
  }

  _cap() {
    const g = this.ctx;
    g.beginPath(); g.moveTo(-121, -34);
    g.bezierCurveTo(-128, -122, -84, -160, 0, -161); g.bezierCurveTo(84, -160, 128, -122, 121, -34);
    g.bezierCurveTo(108, -86, 66, -112, 0, -114); g.bezierCurveTo(-66, -112, -108, -86, -121, -34); g.closePath();
    const cg = g.createLinearGradient(-110, -160, 110, -60);
    cg.addColorStop(0, 'rgba(132,150,172,.88)'); cg.addColorStop(0.5, 'rgba(176,192,208,.82)'); cg.addColorStop(1, 'rgba(120,138,160,.88)');
    g.fillStyle = cg; g.fill();
    g.save(); g.clip();
    g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(-22, -165, 44, 60);
    g.strokeStyle = 'rgba(70,86,106,.5)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(-22, -165); g.lineTo(-22, -104); g.moveTo(22, -165); g.lineTo(22, -104); g.stroke();
    const hl = g.createRadialGradient(-50, -130, 4, -50, -130, 60);
    hl.addColorStop(0, 'rgba(255,255,255,.45)'); hl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hl; g.fillRect(-120, -170, 120, 90);
    g.restore();
    g.strokeStyle = 'rgba(80,96,116,.55)'; g.lineWidth = 2.5; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(-121, -34); g.bezierCurveTo(-108, -86, -66, -112, 0, -114); g.bezierCurveTo(66, -112, 108, -86, 121, -34); g.stroke();
  }
  _hair() {
    const g = this.ctx; g.fillStyle = '#2a1d17'; g.beginPath();
    g.moveTo(-132, -10); g.bezierCurveTo(-148, -150, -70, -192, 8, -186);
    g.bezierCurveTo(96, -182, 150, -130, 132, -8); g.bezierCurveTo(124, -66, 96, -108, 40, -122);
    g.bezierCurveTo(-10, -96, -70, -92, -98, -52); g.bezierCurveTo(-110, -36, -118, -22, -132, -10); g.closePath(); g.fill();
  }

  _brows(p) {
    const g = this.ctx; g.fillStyle = '#5a3a28';
    for (const sx of [-1, 1]) {
      const raise = (sx < 0 ? p.rl : p.rr) + this.flash * 0.9;
      const fw = p.fw;
      const ix = sx * (16 - 7 * fw), ox = sx * 88;
      const iy = -54 - 12 * p.bi - 8 * raise + 7 * fw;
      const py = -72 - 3 * p.bi - 7 * raise;
      const oy = -53 + 10 * p.bo - 5 * raise;
      g.beginPath(); g.moveTo(ix, iy);
      g.quadraticCurveTo(sx * 52, py - 3, ox, oy); g.lineTo(ox, oy + 3.5);
      g.quadraticCurveTo(sx * 52, py + 5.5, ix, iy + 7); g.closePath(); g.fill();
    }
    // forehead wrinkles when brows are high or worried
    const wr = Math.max(0, p.bi * 0.5 + (p.rl + p.rr) * 0.3 + this.flash * 0.5 - 0.25);
    if (wr > 0.05) {
      g.strokeStyle = `rgba(110,55,40,${Math.min(0.28, wr * 0.22)})`; g.lineWidth = 2; g.lineCap = 'round';
      for (let i = 0; i < 2; i++) { g.beginPath(); g.moveTo(-40, -92 - i * 11); g.quadraticCurveTo(0, -97 - i * 11, 40, -92 - i * 11); g.stroke(); }
    }
    if (p.fw > 0.2) {   // glabella furrow
      g.strokeStyle = `rgba(110,55,40,${Math.min(0.3, p.fw * 0.35)})`; g.lineWidth = 2;
      for (const sx of [-1, 1]) { g.beginPath(); g.moveTo(sx * 5, -62); g.lineTo(sx * 5, -42); g.stroke(); }
    }
  }

  _eye(x, y, side) {
    const g = this.ctx, p = this.p, sad = p.sad;
    const smile = (p.smL + p.smR) / 2;
    const squint = Math.max(0, smile) * 0.3;
    const gazeLid = this.gaze.y > 0 ? 1 - 0.2 * this.gaze.y : 1 + 0.12 * -this.gaze.y;
    const open = Math.max(0.05, Math.min(1.5, p.eye) * (1 - squint) * gazeLid * (1 - this.blink));
    const rx = 26, ry = 12.5 * open;
    g.save(); g.translate(x, y);
    g.rotate(side * (0.16 * sad - 0.05 * Math.max(0, smile)));         // outer corners droop when sad, lift when smiling
    g.fillStyle = 'rgba(110,50,40,.14)'; g.beginPath(); g.ellipse(0, -2, 34, 22, 0, 0, Math.PI * 2); g.fill();
    const ug = g.createRadialGradient(0, 16, 2, 0, 16, 26);
    ug.addColorStop(0, `rgba(160,80,90,${0.16 + sad * 0.1})`); ug.addColorStop(1, 'rgba(160,80,90,0)');
    g.fillStyle = ug; g.fillRect(-30, 4, 60, 30);
    g.beginPath(); g.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2); g.save(); g.clip();
    g.fillStyle = '#f2efe9'; g.fillRect(-rx, -ry, rx * 2, ry * 2);
    g.fillStyle = `rgba(200,90,90,${0.08 + sad * 0.2})`; g.fillRect(-rx, -ry, rx * 2, ry * 2);
    const ix = this.gaze.x * 9 + this.pose.yaw * 6, iy = this.gaze.y * 4 + this.pose.pitch * 3;
    const ir = 12.5 + (p.eye > 1.2 ? -1 : 0);
    const ig = g.createRadialGradient(ix, iy, 2, ix, iy, ir);
    ig.addColorStop(0, '#8d8a52'); ig.addColorStop(0.55, '#5e6038'); ig.addColorStop(1, '#2c2c18');
    g.fillStyle = ig; g.beginPath(); g.arc(ix, iy, ir, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(20,20,10,.55)'; g.lineWidth = 1.6; g.beginPath(); g.arc(ix, iy, ir - 0.2, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#080604'; g.beginPath(); g.arc(ix, iy, 5 + (this.state === 'listening' ? 0.8 : 0), 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.92)'; g.beginPath(); g.arc(ix - 4, iy - 4, 2.6, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(ix + 4, iy + 3, 1.3, 0, Math.PI * 2); g.fill();
    const lg = g.createLinearGradient(0, -ry, 0, 0);
    lg.addColorStop(0, 'rgba(60,25,18,.5)'); lg.addColorStop(1, 'rgba(60,25,18,0)');
    g.fillStyle = lg; g.fillRect(-rx, -ry, rx * 2, ry);
    g.restore();
    g.strokeStyle = '#2a1812'; g.lineWidth = 3.4; g.lineCap = 'round';
    g.beginPath(); g.ellipse(0, 0, rx, ry, 0, Math.PI, Math.PI * 2); g.stroke();
    g.strokeStyle = `rgba(185,80,85,${0.5 + sad * 0.35})`; g.lineWidth = 3;
    g.beginPath(); g.ellipse(0, 0.5, rx - 1, ry, 0, 0.12 * Math.PI, 0.88 * Math.PI); g.stroke();
    g.strokeStyle = `rgba(255,255,255,${0.25 + sad * 0.5})`; g.lineWidth = 1.6;
    g.beginPath(); g.ellipse(0, -0.8, rx - 4, Math.max(0.2, ry - 1.5), 0, 0.2 * Math.PI, 0.8 * Math.PI); g.stroke();
    g.strokeStyle = 'rgba(110,55,40,.38)'; g.lineWidth = 2;
    g.beginPath(); g.ellipse(0, -3, rx + 2, ry + 6 * open, 0, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
    // lower-lid bulge when smiling (smiling eyes)
    if (squint > 0.04) {
      g.strokeStyle = `rgba(110,55,40,${squint * 0.9})`; g.lineWidth = 2;
      g.beginPath(); g.ellipse(0, 6, rx - 2, 6, 0, 0.1 * Math.PI, 0.9 * Math.PI); g.stroke();
    }
    g.restore();
  }

  _nose(smile) {
    const g = this.ctx;
    g.strokeStyle = 'rgba(120,60,40,.33)'; g.lineWidth = 3; g.lineCap = 'round';
    g.beginPath(); g.moveTo(-6, -8); g.quadraticCurveTo(-12, 30, -16, 44); g.stroke();
    g.beginPath(); g.moveTo(-17, 46 - smile * 2); g.quadraticCurveTo(0, 58, 17, 46 - smile * 2); g.stroke();
    g.fillStyle = 'rgba(70,30,25,.42)';
    for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(sx * (9 + Math.max(0, smile) * 1.5), 48, 5, 3, 0, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = 'rgba(255,255,255,.15)'; g.beginPath(); g.ellipse(3, 18, 5, 22, 0.05, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(255,255,255,.2)'; g.beginPath(); g.ellipse(2, 40, 5, 3, 0, 0, Math.PI * 2); g.fill();
  }

  /* ---------- mouth driven by the viseme state ---------- */
  _mouth(x, y) {
    const g = this.ctx, p = this.p, V = this.v;
    const sL = p.smL, sR = p.smR, sm = (sL + sR) / 2;
    const o = Math.min(1, V.o), rd = V.r, wd = V.w, pr = V.p, bt = V.b;
    const w = (33 + sm * 7) * (1 + 0.22 * wd - 0.36 * rd) * (1 - 0.06 * pr);
    const cL = -sL * 11 + o * 1.5, cR = -sR * 11 + o * 1.5;       // corner heights (asymmetric smile)
    const oh = o * 36;                                             // opening height
    const thick = (7 + rd * 4 - pr * 2.5 - Math.abs(sm) * 1.5);
    const midUp = 0, midLo = 2 * oh + 2;
    g.save(); g.translate(x, y);

    const edge = (c1y, midY, c2y) => g.quadraticCurveTo(0, midY, w, c2y);

    // mouth cavity
    if (o > 0.05 || (sm > 0.5 && wd > 0.2)) {
      g.beginPath(); g.moveTo(-w, cL); g.quadraticCurveTo(0, 0, w, cR);
      g.quadraticCurveTo(0, midLo + rd * 6, -w, cL); g.closePath();
      g.fillStyle = '#4a1519'; g.fill();
      g.save(); g.clip();
      const th = Math.min(16, 5 + o * 14);
      g.fillStyle = '#f2efe8'; g.fillRect(-w, -3, w * 2, th * (1 - rd * 0.3));        // upper teeth
      if (o > 0.38) { g.fillStyle = 'rgba(232,228,218,.92)'; g.fillRect(-w * 0.75, oh * 1.25 - 2, w * 1.5, 8); }  // lower teeth
      const tg = V.t;
      g.fillStyle = '#b9535c'; g.beginPath();
      g.ellipse(0, tg > 0.3 ? th * 0.75 : oh * 1.1, w * (0.42 + tg * 0.05), tg > 0.3 ? 3.5 + o * 3 : 6 + o * 6, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(30,5,8,.35)'; g.fillRect(-w, oh * 0.9, w * 2, oh);        // dark throat
      g.restore();
    }
    // lower lip
    const ll = g.createLinearGradient(0, oh, 0, oh + thick * 2);
    ll.addColorStop(0, this.skin.lipHi); ll.addColorStop(1, this.skin.lip);
    g.fillStyle = ll; g.beginPath(); g.moveTo(-w, cL);
    g.quadraticCurveTo(0, midLo, w, cR);
    g.bezierCurveTo(w * 0.7, midLo * 0.5 + thick * 2.1 + 5, -w * 0.7, midLo * 0.5 + thick * 2.1 + 5, -w, cL); g.fill();
    // lip bite for f / v
    if (bt > 0.3) {
      g.fillStyle = '#f2efe8'; g.beginPath(); g.moveTo(-w * 0.6, 0); g.lineTo(w * 0.6, 0);
      g.lineTo(w * 0.55, 8 + oh * 0.5); g.quadraticCurveTo(0, 11 + oh * 0.5, -w * 0.55, 8 + oh * 0.5); g.closePath(); g.fill();
    }
    // upper lip with cupid's bow
    g.fillStyle = this.skin.lip; g.beginPath(); g.moveTo(-w, cL);
    g.bezierCurveTo(-w * 0.6, -3 - rd * 2, -w * 0.3, -9 - thick * 0.3, -4, -7 - thick * 0.3);
    g.quadraticCurveTo(0, -4 - thick * 0.3, 4, -7 - thick * 0.3);
    g.bezierCurveTo(w * 0.3, -9 - thick * 0.3, w * 0.6, -3 - rd * 2, w, cR);
    g.quadraticCurveTo(0, 1 - pr * 0, -w, cL); g.fill();
    // closed-lip line
    g.strokeStyle = 'rgba(70,25,30,.55)'; g.lineWidth = 1.8 + pr * 0.6; g.lineCap = 'round';
    if (o < 0.12) { g.beginPath(); g.moveTo(-w, cL); g.quadraticCurveTo(0, 1, w, cR); g.stroke(); }
    g.strokeStyle = 'rgba(255,255,255,.22)'; g.lineWidth = 2.2;
    g.beginPath(); g.moveTo(-w * 0.4, oh + 6); g.quadraticCurveTo(0, oh + 10, w * 0.4, oh + 6); g.stroke();
    // corner dimples
    g.fillStyle = `rgba(80,35,30,${0.12 + Math.abs(sm) * 0.2})`;
    g.beginPath(); g.arc(-w - 2, cL + 1, 2.6, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.arc(w + 2, cR + 1, 2.6, 0, Math.PI * 2); g.fill();
    // chin crease when frowning
    if (sm < -0.2) {
      g.strokeStyle = `rgba(90,40,35,${Math.min(0.32, -sm * 0.3)})`; g.lineWidth = 2;
      g.beginPath(); g.moveTo(-15, oh + 26); g.quadraticCurveTo(0, oh + 21, 15, oh + 26); g.stroke();
    }
    g.restore();
  }
}
/* ---- Piper phonemes (IPA + seconds) -> viseme timeline ---- */
const IPA_V = {};
[['ɑaɐæʌ', 'a'], ['ɒɔoɵø', 'o'], ['ɛeɜɝ', 'e'], ['əɘɚ', 'schwa'], ['ɪiɨᵻy', 'i'], ['uʊʉɯ', 'u'],
 ['pbm', 'm'], ['fv', 'f'], ['wʍ', 'w'], ['ʃʒ', 'sh'], ['θð', 'th'], ['sz', 's'], ['lɫɭ', 'l'],
 ['tdnɾɳ', 't'], ['kgɡŋxɣq', 'k'], ['ɹrɻɽ', 'r'], ['j', 'i'], ['hɦ', 'h'], ['ʧʤ', 'ch']]
  .forEach(([chars, key]) => { for (const c of chars) IPA_V[c] = key; });
const IPA_MARKS = 'ˈˌːˑ';
const VOWEL_KEYS = new Set(['a', 'e', 'i', 'o', 'u', 'schwa']);
Avatar.phonemeTimeline = function (phs) {
  const items = []; let t = 0, stress = false;
  for (const [ph, d] of phs) {
    const c = ph[0];
    if (IPA_MARKS.includes(c)) {                       // stress / length marks: no mouth shape of their own
      if (c === 'ˈ') stress = true;
      if (items.length) items[items.length - 1].t1 += d;
      t += d; continue;
    }
    const key = IPA_V[c];
    const v = key ? VIS[key] : (/[a-zA-Zɐ-ʯ]/.test(c) ? { o: 0.25 } : null);   // spaces/punctuation -> closed
    items.push({ t0: t, t1: t + d, v, k: key, stress: stress && VOWEL_KEYS.has(key) });
    stress = false; t += d;
  }
  return { items, end: t };
};
window.Avatar = Avatar;
