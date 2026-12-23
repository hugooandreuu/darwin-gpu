// Records a vertical 1080×1920 video: the world above, the learning curve below.
import { FONT, drawChart } from './chart.js';

const [WIDTH, HEIGHT, FPS] = [1080, 1920, 30];
const WORLD = { y: 270, height: 1080 };
const TYPES = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];

export class Video {
  static supported = () => typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;

  constructor(device, format) {
    this.world = new OffscreenCanvas(WIDTH, WORLD.height);
    this.gpu = this.world.getContext('webgpu');
    this.gpu.configure({ device, format });
    this.canvas = document.createElement('canvas');
    Object.assign(this.canvas, { width: WIDTH, height: HEIGHT });
    this.ctx = this.canvas.getContext('2d');
    this.last = -Infinity;
  }

  start() {
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const chunks = (this.chunks = []);
    this.recorder = new MediaRecorder(this.canvas.captureStream(FPS), { mimeType: type, videoBitsPerSecond: 16e6 });
    this.recorder.ondataavailable = (e) => chunks.push(e.data);
    this.recorder.start(1000);
    this.since = performance.now();
  }

  get seconds() {
    return Math.floor((performance.now() - this.since) / 1000);
  }

  /** Draws one frame. `texts` is {title, generation, chart}. */
  frame(now, renderer, camera, { title, generation, chart }) {
    if (now - this.last < 1000 / FPS - 4) return;
    this.last = now;
    renderer.draw(this.gpu, camera);
    const { ctx } = this;
    ctx.fillStyle = '#241d18';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    ctx.drawImage(this.world, 0, WORLD.y);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f6eadb';
    ctx.font = `600 76px ${FONT}`;
    ctx.fillText(title, 60, 160);
    ctx.fillStyle = '#ff8a35';
    ctx.font = `400 50px ${FONT}`;
    ctx.fillText(generation, 60, 226);
    drawChart(ctx, { x: 0, y: WORLD.y + WORLD.height, width: WIDTH, height: 400, unit: 2.4 }, chart);
    ctx.fillStyle = '#b9a897';
    ctx.font = `400 38px ${FONT}`;
    ctx.fillText('Darwin GPU', 60, 1830);
  }

  /** @returns {Promise<Blob>} */
  stop() {
    const { recorder, chunks } = this; // another recording may start before this one closes
    return new Promise((done) => {
      recorder.onstop = () => {
        for (const track of recorder.stream.getTracks()) track.stop();
        done(new Blob(chunks, { type: recorder.mimeType }));
      };
      recorder.stop();
    });
  }
}
