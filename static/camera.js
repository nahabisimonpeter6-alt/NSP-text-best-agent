/* Webcam for NSP. Camera is OFF until you turn it on. Frames are only captured when
   a question needs them, and are sent to the brain you configured (with Ollama they
   never leave your PC). */
class Camera {
  constructor(video) { this.video = video; this.stream = null; this.canvas = document.createElement('canvas'); }
  get on() { return !!this.stream && this.video.readyState >= 2; }
  async start() {
    if (this.stream) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false,
    });
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    await new Promise((res) => { if (this.video.readyState >= 2) res(); else this.video.onloadeddata = () => res(); });
  }
  stop() {
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.stream = null; this.video.srcObject = null;
  }
  /* current frame as base64 JPEG (no data: prefix). Not mirrored, so left/right are true. */
  capture(maxSide = 896, quality = 0.82) {
    if (!this.on) return null;
    const vw = this.video.videoWidth, vh = this.video.videoHeight; if (!vw || !vh) return null;
    const k = Math.min(1, maxSide / Math.max(vw, vh));
    this.canvas.width = Math.round(vw * k); this.canvas.height = Math.round(vh * k);
    this.canvas.getContext('2d').drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
    return this.canvas.toDataURL('image/jpeg', quality).split(',')[1];
  }
}
window.Camera = Camera;
