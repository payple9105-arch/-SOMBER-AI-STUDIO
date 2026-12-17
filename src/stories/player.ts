// Reproductor de historias: dibuja cada escena en un <canvas> con movimiento de
// cámara (zoom / paneo), fundido entre escenas, subtítulos y la voz de cada escena.
// El mismo dibujo sirve para la vista previa y para exportar el vídeo (MediaRecorder).
import type { Motion, Scene } from "../lib/supabase";

export type PlayerScene = Pick<Scene, "id" | "narration" | "motion" | "image_url" | "audio_url" | "video_url" | "duration_sec">;

const FADE = 0.5; // segundos de fundido
const PAD = 0.4; // respiro tras la narración

export const CANVAS_SIZE: Record<string, [number, number]> = {
  "16:9": [1280, 720],
  "9:16": [720, 1280],
  "1:1": [1080, 1080],
};

/** Duración de una escena: la del audio o una estimación por palabras (150 ppm). */
export function sceneSeconds(s: PlayerScene): number {
  if (s.duration_sec && s.duration_sec > 0) return s.duration_sec + PAD;
  const words = s.narration.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(3, words / 2.5) + PAD;
}

export function totalSeconds(scenes: PlayerScene[]): number {
  return scenes.reduce((t, s) => t + sceneSeconds(s), 0);
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** Transformación de la cámara en el instante p (0..1) de la escena. */
export function cameraAt(motion: Motion, p: number): { scale: number; dx: number; dy: number } {
  const e = p * p * (3 - 2 * p); // suavizado
  switch (motion) {
    case "zoom_in": return { scale: 1 + 0.14 * e, dx: 0, dy: 0 };
    case "zoom_out": return { scale: 1.14 - 0.14 * e, dx: 0, dy: 0 };
    case "pan_left": return { scale: 1.14, dx: 0.06 - 0.12 * e, dy: 0 };
    case "pan_right": return { scale: 1.14, dx: -0.06 + 0.12 * e, dy: 0 };
    default: return { scale: 1, dx: 0, dy: 0 };
  }
}

/** Trocea la narración en subtítulos de ~10 palabras repartidos en el tiempo. */
export function subtitleAt(text: string, p: number): string {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += 10) chunks.push(words.slice(i, i + 10).join(" "));
  return chunks[Math.min(chunks.length - 1, Math.floor(p * chunks.length))];
}

type Media = { img?: HTMLImageElement; video?: HTMLVideoElement; audio?: HTMLAudioElement; tainted: boolean };

function loadImage(url: string): Promise<{ el: HTMLImageElement; tainted: boolean }> {
  return new Promise((resolve) => {
    const el = new Image();
    el.crossOrigin = "anonymous";
    el.onload = () => resolve({ el, tainted: false });
    el.onerror = () => {
      // Sin CORS se puede ver, pero no grabar el vídeo.
      const plain = new Image();
      plain.onload = () => resolve({ el: plain, tainted: true });
      plain.onerror = () => resolve({ el: plain, tainted: false });
      plain.src = url;
    };
    el.src = url;
  });
}

export class StoryPlayer {
  private ctx: CanvasRenderingContext2D;
  private media = new Map<string, Media>();
  private audioCtx?: AudioContext;
  private audioDest?: MediaStreamAudioDestinationNode;
  private wired = new WeakSet<HTMLMediaElement>();
  private raf = 0;
  private startedAt = 0;
  private offset = 0;
  private current = -1;
  playing = false;
  onTick?: (t: number, sceneIndex: number) => void;
  onEnd?: () => void;

  constructor(private canvas: HTMLCanvasElement, private scenes: PlayerScene[]) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Tu navegador no puede dibujar el vídeo.");
    this.ctx = ctx;
  }

  get duration() { return totalSeconds(this.scenes); }

  get canExport() {
    return [...this.media.values()].every((m) => !m.tainted);
  }

  /** Descarga imágenes, vídeos y audios (en paralelo, de 6 en 6). */
  async load(onProgress?: (done: number, total: number) => void) {
    let done = 0;
    const queue = [...this.scenes];
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        const m: Media = { tainted: false };
        if (s.video_url) {
          const v = document.createElement("video");
          v.crossOrigin = "anonymous"; v.muted = true; v.loop = true; v.playsInline = true; v.preload = "auto";
          v.src = s.video_url;
          m.video = v;
        }
        if (s.image_url) {
          const { el, tainted } = await loadImage(s.image_url);
          m.img = el; m.tainted = tainted;
        }
        if (s.audio_url) {
          const a = new Audio();
          a.crossOrigin = "anonymous"; a.preload = "auto"; a.src = s.audio_url;
          m.audio = a;
        }
        this.media.set(s.id, m);
        onProgress?.(++done, this.scenes.length);
      }
    };
    await Promise.all(Array.from({ length: 6 }, worker));
    this.drawAt(0);
  }

  private sceneAt(t: number): { i: number; local: number; len: number } {
    let acc = 0;
    for (let i = 0; i < this.scenes.length; i++) {
      const len = sceneSeconds(this.scenes[i]);
      if (t < acc + len || i === this.scenes.length - 1) return { i, local: Math.max(0, t - acc), len };
      acc += len;
    }
    return { i: 0, local: 0, len: 1 };
  }

  private drawScene(i: number, local: number, len: number, alpha: number) {
    const s = this.scenes[i];
    const m = this.media.get(s.id);
    const { width: W, height: H } = this.canvas;
    const src: CanvasImageSource | undefined = m?.video && m.video.readyState >= 2 ? m.video : m?.img?.complete && m.img.naturalWidth ? m.img : undefined;
    this.ctx.globalAlpha = alpha;
    if (!src) {
      this.ctx.fillStyle = "#171a33"; this.ctx.fillRect(0, 0, W, H);
      this.ctx.globalAlpha = 1;
      return;
    }
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : (src as HTMLImageElement).naturalWidth;
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : (src as HTMLImageElement).naturalHeight;
    const cover = Math.max(W / sw, H / sh);
    const cam = cameraAt(m?.video ? "still" : s.motion, Math.min(1, local / len));
    const w = sw * cover * cam.scale, h = sh * cover * cam.scale;
    this.ctx.drawImage(src, (W - w) / 2 + cam.dx * W, (H - h) / 2 + cam.dy * H, w, h);
    this.ctx.globalAlpha = 1;
  }

  private drawSubtitle(text: string) {
    if (!text) return;
    const { width: W, height: H } = this.canvas;
    const size = Math.round(Math.min(W, H) * 0.045);
    this.ctx.font = `600 ${size}px Figtree, system-ui, sans-serif`;
    this.ctx.textAlign = "center"; this.ctx.textBaseline = "middle";
    const maxW = W * 0.86;
    const lines: string[] = [];
    let line = "";
    for (const word of text.split(" ")) {
      const test = line ? `${line} ${word}` : word;
      if (this.ctx.measureText(test).width > maxW && line) { lines.push(line); line = word; } else line = test;
    }
    if (line) lines.push(line);
    const lh = size * 1.3;
    const y0 = H - H * 0.1 - (lines.length - 1) * lh;
    lines.forEach((l, k) => {
      const y = y0 + k * lh;
      const tw = this.ctx.measureText(l).width;
      this.ctx.fillStyle = "rgba(10,11,25,.62)";
      this.ctx.fillRect(W / 2 - tw / 2 - size * 0.4, y - lh / 2, tw + size * 0.8, lh);
      this.ctx.fillStyle = "#fff";
      this.ctx.fillText(l, W / 2, y);
    });
  }

  drawAt(t: number) {
    const { width: W, height: H } = this.canvas;
    this.ctx.fillStyle = "#000"; this.ctx.fillRect(0, 0, W, H);
    if (!this.scenes.length) return 0;
    const { i, local, len } = this.sceneAt(t);
    this.drawScene(i, local, len, 1);
    if (i + 1 < this.scenes.length && len - local < FADE) {
      this.drawScene(i + 1, 0, sceneSeconds(this.scenes[i + 1]), 1 - (len - local) / FADE);
    }
    this.drawSubtitle(subtitleAt(this.scenes[i].narration, Math.min(1, local / Math.max(0.1, len - PAD))));
    return i;
  }

  private wire(el: HTMLMediaElement) {
    if (!this.audioCtx || this.wired.has(el)) return;
    const node = this.audioCtx.createMediaElementSource(el);
    node.connect(this.audioCtx.destination);
    if (this.audioDest) node.connect(this.audioDest);
    this.wired.add(el);
  }

  private enterScene(i: number, local: number) {
    for (const [, m] of this.media) { m.audio?.pause(); m.video?.pause(); }
    const m = this.media.get(this.scenes[i].id);
    if (m?.audio) {
      this.wire(m.audio);
      m.audio.currentTime = Math.min(local, (m.audio.duration || 999) - 0.05);
      if (local < (m.audio.duration || 999)) void m.audio.play().catch(() => {});
    }
    if (m?.video) { m.video.currentTime = 0; void m.video.play().catch(() => {}); }
    this.current = i;
  }

  private ensureAudio() {
    if (!this.audioCtx) {
      this.audioCtx = new AudioContext();
      this.audioDest = this.audioCtx.createMediaStreamDestination();
    }
    void this.audioCtx.resume();
  }

  play(from = this.offset) {
    if (this.playing) return;
    this.ensureAudio();
    this.playing = true;
    this.offset = from;
    this.startedAt = performance.now() / 1000 - from;
    this.current = -1;
    const loop = () => {
      if (!this.playing) return;
      const t = performance.now() / 1000 - this.startedAt;
      if (t >= this.duration) {
        this.drawAt(this.duration - 0.01);
        this.stop();
        this.onEnd?.();
        return;
      }
      const i = this.drawAt(t);
      if (i !== this.current) {
        const { local } = this.sceneAt(t);
        this.enterScene(i, local);
      }
      this.onTick?.(t, i);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  pause() {
    if (!this.playing) return;
    this.offset = performance.now() / 1000 - this.startedAt;
    this.stop(false);
  }

  stop(reset = true) {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const [, m] of this.media) { m.audio?.pause(); m.video?.pause(); }
    if (reset) this.offset = 0;
  }

  seek(t: number) {
    const was = this.playing;
    this.stop(false);
    this.offset = Math.max(0, Math.min(t, this.duration));
    this.drawAt(this.offset);
    this.onTick?.(this.offset, this.sceneAt(this.offset).i);
    if (was) this.play(this.offset);
  }

  /** Graba la historia entera en tiempo real y devuelve el archivo de vídeo. */
  async record(onTick?: (t: number) => void, signal?: AbortSignal): Promise<{ blob: Blob; ext: string }> {
    if (!this.canExport) throw new Error("Algunas imágenes no permiten grabarse desde el navegador. Regenera esas escenas.");
    if (typeof MediaRecorder === "undefined" || !this.canvas.captureStream) throw new Error("Tu navegador no puede grabar vídeo. Prueba con Chrome.");
    this.ensureAudio();
    // Conectar todos los audios antes de grabar para que entren en la pista.
    for (const [, m] of this.media) if (m.audio) this.wire(m.audio);
    const stream = new MediaStream([
      ...this.canvas.captureStream(30).getVideoTracks(),
      ...(this.audioDest?.stream.getAudioTracks() ?? []),
    ]);
    const types = ["video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
    const mimeType = types.find((t) => MediaRecorder.isTypeSupported(t)) || "";
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const done = new Promise<void>((resolve) => { rec.onstop = () => resolve(); });
    const prevTick = this.onTick, prevEnd = this.onEnd;
    this.onTick = (t, i) => { prevTick?.(t, i); onTick?.(t); };
    const ended = new Promise<void>((resolve) => { this.onEnd = () => resolve(); });
    const aborted = new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
    rec.start(1000);
    this.stop();
    this.play(0);
    await Promise.race([ended, aborted]);
    this.stop();
    rec.stop();
    await done;
    this.onTick = prevTick; this.onEnd = prevEnd;
    if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
    const type = rec.mimeType || mimeType || "video/webm";
    return { blob: new Blob(chunks, { type }), ext: type.includes("mp4") ? "mp4" : "webm" };
  }

  destroy() {
    this.stop();
    for (const [, m] of this.media) {
      m.audio?.removeAttribute("src"); m.video?.removeAttribute("src");
    }
    void this.audioCtx?.close();
  }
}
