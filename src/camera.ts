/** The phone's back camera, shown full screen behind the gun. */
export class Camera {
  private stream?: MediaStream;
  constructor(readonly video: HTMLVideoElement) {}

  async start() {
    if (this.live) return;
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('The camera only works on a secure (https) address.');
    this.stop();
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      });
    } catch (e: any) {
      if (e?.name === 'NotAllowedError') throw new Error('The camera is blocked for this site. Allow it in your browser’s site settings, then try again.');
      if (e?.name === 'NotFoundError') throw new Error('No camera found on this device.');
      throw new Error('The camera could not start. Close other apps that use it, then try again.');
    }
    this.video.srcObject = this.stream;
    await this.video.play();
  }

  get live() { return !!this.stream?.getVideoTracks().some(t => t.readyState === 'live'); }

  stop() { this.stream?.getTracks().forEach(t => t.stop()); this.stream = undefined; this.video.srcObject = null; }

  /** The square around the crosshair, in video pixels. It matches a centred square as wide as the screen's short side. */
  aimSquare(screenW: number, screenH: number, zoom: number) {
    const vw = this.video.videoWidth, vh = this.video.videoHeight;
    if (!vw || !vh) return null;
    const scale = Math.max(screenW / vw, screenH / vh) * zoom; // object-fit: cover
    const side = Math.min(screenW, screenH) / scale;
    return { x: (vw - side) / 2, y: (vh - side) / 2, side };
  }
}
