/* Offline voice helpers.
   MicVAD       - records the mic, detects when you start/stop talking, and hands
                  each utterance (16 kHz mono Int16) to a callback -> sent to Whisper.
   OfflinePlayer - fetches Piper audio from the server, plays it, and exposes the
                  audio clock + loudness so the avatar's mouth stays in sync.
*/
class MicVAD {
  constructor(o = {}) {
    this.onUtterance = o.onUtterance || (() => {});
    this.onLevel = o.onLevel || (() => {});
    this.onSpeech = o.onSpeech || (() => {});
    this.onCancel = o.onCancel || (() => {});
    this.endSilenceMs = o.endSilenceMs || 900;
    this.running = false; this.paused = true; this.holdoff = 0;
    this.floor = 0.004; this._p = 0; this._last = 0;
    this._clear();
  }

  async start() {
    if (this.running) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    let ctx, src;
    try { ctx = new AudioContext({ sampleRate: 16000 }); src = ctx.createMediaStreamSource(this.stream); }
    catch { ctx = new AudioContext(); src = ctx.createMediaStreamSource(this.stream); }
    this.ctx = ctx; this.inRate = ctx.sampleRate;
    await ctx.audioWorklet.addModule('/static/mic-worklet.js');
    const node = new AudioWorkletNode(ctx, 'nsp-capture');
    const mute = ctx.createGain(); mute.gain.value = 0;        // keep the graph alive, make no sound
    src.connect(node); node.connect(mute); mute.connect(ctx.destination);
    node.port.onmessage = (e) => this._chunk(e.data);
    this.node = node; this.running = true; this.paused = true;
  }

  stop() {
    this.running = false; this.paused = true; this._clear();
    try { this.stream && this.stream.getTracks().forEach((t) => t.stop()); } catch {}
    try { this.ctx && this.ctx.close(); } catch {}
    this.stream = this.ctx = this.node = null; this.onLevel(0);
  }
  pause() { this.paused = true; this._clear(); this.onLevel(0); }
  resume() { this.paused = false; this.holdoff = performance.now() + 350; this._clear(); }

  _clear() { this.pre = []; this.preN = 0; this.sp = null; this.voicedRun = 0; }

  _resample(input) {
    const ratio = this.inRate / 16000;
    const arr = new Float32Array(input.length + 1); arr[0] = this._last; arr.set(input, 1);
    const out = []; let p = this._p;
    while (p < arr.length - 1) { const i = Math.floor(p), f = p - i; out.push(arr[i] * (1 - f) + arr[i + 1] * f); p += ratio; }
    this._p = p - (arr.length - 1); this._last = input[input.length - 1];
    return Float32Array.from(out);
  }

  _chunk(input) {
    const x = this.inRate === 16000 ? input : this._resample(input);
    if (!x.length) return;
    let sum = 0; for (let i = 0; i < x.length; i++) sum += x[i] * x[i];
    const rms = Math.sqrt(sum / x.length), ms = x.length / 16;
    this.onLevel(this.paused ? 0 : Math.min(1, rms * 10));
    if (this.paused || performance.now() < this.holdoff) { this._clear(); return; }

    const voiced = rms > Math.max(0.012, this.floor * 3);
    if (!this.sp) {
      this.pre.push(x); this.preN += x.length;                      // keep ~0.4 s before speech starts
      while (this.preN > 6400 && this.pre.length > 1) this.preN -= this.pre.shift().length;
      if (!voiced) { this.floor = Math.min(0.03, 0.97 * this.floor + 0.03 * rms); this.voicedRun = 0; return; }
      this.voicedRun += ms;
      if (this.voicedRun >= 70) {
        this.sp = { chunks: this.pre, samples: this.preN, voicedMs: this.voicedRun, silenceMs: 0 };
        this.pre = []; this.preN = 0; this.onSpeech();
      }
      return;
    }
    const sp = this.sp; sp.chunks.push(x); sp.samples += x.length;
    if (voiced) { sp.silenceMs = 0; sp.voicedMs += ms; } else sp.silenceMs += ms;
    if (sp.silenceMs >= this.endSilenceMs || sp.samples > 16000 * 25) this._finish();
  }

  _finish() {
    const sp = this.sp; this.sp = null; this.voicedRun = 0;
    if (sp.voicedMs < 250) { this.onCancel(); return; }             // a click or cough, not speech
    const all = new Float32Array(sp.samples); let o = 0;
    for (const c of sp.chunks) { all.set(c, o); o += c.length; }
    const end = all.length - Math.max(0, Math.round(sp.silenceMs * 16) - 4800);   // keep 0.3 s of tail
    const pcm = new Int16Array(Math.max(1, end));
    for (let i = 0; i < pcm.length; i++) pcm[i] = Math.max(-1, Math.min(1, all[i])) * 32767;
    this.paused = true;                                              // app resumes after transcribing
    this.onLevel(0); this.onUtterance(pcm);
  }
}

class OfflinePlayer {
  constructor() { this.ctx = null; this.src = null; this.done = null; }
  ensure() {
    if (!this.ctx) {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      this.an = this.ctx.createAnalyser(); this.an.fftSize = 512; this.an.connect(this.ctx.destination);
      this.buf = new Float32Array(this.an.fftSize);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }
  level() {
    this.an.getFloatTimeDomainData(this.buf);
    let s = 0; for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    return Math.min(1, Math.sqrt(s / this.buf.length) * 6);
  }
  async fetch(text, rate, voice) {
    const r = await fetch('/api/tts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, rate, voice }),
    });
    const j = await r.json();
    if (!r.ok || j.error) throw new Error(j.error || 'tts failed');
    this.ensure();
    const bytes = Uint8Array.from(atob(j.wav), (c) => c.charCodeAt(0));
    const audio = await this.ctx.decodeAudioData(bytes.buffer);
    return { audio, phonemes: j.phonemes, dur: j.dur };
  }
  play(sp, onTimeline) {
    this.ensure();
    const src = this.ctx.createBufferSource(); src.buffer = sp.audio; src.connect(this.an);
    const t0 = this.ctx.currentTime + 0.04;
    onTimeline({ clock: () => this.ctx.currentTime - t0, level: () => this.level() });
    return new Promise((resolve) => {
      this.done = resolve; this.src = src;
      src.onended = () => resolve();
      src.start(t0);
    });
  }
  stop() { try { this.src && this.src.stop(); } catch {} if (this.done) this.done(); this.src = null; }
}
window.MicVAD = MicVAD; window.OfflinePlayer = OfflinePlayer;
