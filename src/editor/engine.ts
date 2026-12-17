// Motor del editor: dibuja la línea de tiempo en un <canvas>, mezcla el audio
// (vídeos, música y locuciones) y graba el resultado con MediaRecorder.
import { FADE, SIZE, clipAt, clipLength, clipStart, filterCss, totalLength, wrapLines, type AudioItem, type Clip, type Project, type TextItem } from "./model";

type ClipMedia = { video?: HTMLVideoElement; img?: HTMLImageElement; gain?: GainNode };
type AudioMedia = { el: HTMLAudioElement; gain?: GainNode };

export class EditorEngine {
  private ctx: CanvasRenderingContext2D;
  private clipMedia = new Map<string, ClipMedia>();
  private audioMedia = new Map<string, AudioMedia>();
  private ac?: AudioContext;
  private dest?: MediaStreamAudioDestinationNode;
  private raf = 0;
  private startedAt = 0;
  private current = -1;
  t = 0;
  playing = false;
  project: Project;
  onTick?: (t: number) => void;
  onEnd?: () => void;

  constructor(private canvas: HTMLCanvasElement, project: Project) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("view.noCanvas");
    this.ctx = ctx;
    this.project = project;
  }

  get duration() { return totalLength(this.project); }

  /** Cambia el proyecto (edición) sin perder la posición. */
  setProject(p: Project) {
    this.project = p;
    const [w, h] = SIZE[p.aspect];
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    for (const c of p.clips) this.media(c);
    for (const a of p.audios) this.audio(a);
    if (this.playing) { this.current = -1; } else this.draw(this.t);
  }

  private media(c: Clip): ClipMedia {
    let m = this.clipMedia.get(c.id);
    if (!m) {
      m = {};
      if (c.kind === "video") {
        const v = document.createElement("video");
        v.crossOrigin = "anonymous"; v.playsInline = true; v.preload = "auto"; v.src = c.src;
        v.onloadeddata = () => { if (!this.playing) this.draw(this.t); };
        // En pausa, el fotograma nuevo llega después de saltar: hay que volver a pintar.
        v.onseeked = () => { if (!this.playing) this.draw(this.t); };
        m.video = v;
      } else {
        const img = new Image();
        img.crossOrigin = "anonymous"; img.src = c.src;
        img.onload = () => { if (!this.playing) this.draw(this.t); };
        m.img = img;
      }
      this.clipMedia.set(c.id, m);
    }
    // Los vídeos divididos comparten archivo: cada trozo tiene su propio elemento.
    if (m.video && m.video.src !== c.src) m.video.src = c.src;
    return m;
  }

  private audio(a: AudioItem): AudioMedia {
    let m = this.audioMedia.get(a.id);
    if (!m) {
      const el = new Audio();
      el.crossOrigin = "anonymous"; el.preload = "auto"; el.src = a.src;
      m = { el };
      this.audioMedia.set(a.id, m);
    }
    return m;
  }

  private ensureAudio() {
    if (!this.ac) {
      this.ac = new AudioContext();
      this.dest = this.ac.createMediaStreamDestination();
    }
    void this.ac.resume();
  }

  private route(el: HTMLMediaElement): GainNode | undefined {
    if (!this.ac) return undefined;
    const g = this.ac.createGain();
    this.ac.createMediaElementSource(el).connect(g);
    g.connect(this.ac.destination);
    if (this.dest) g.connect(this.dest);
    return g;
  }

  private drawSource(c: Clip, m: ClipMedia, alpha: number) {
    const { width: W, height: H } = this.canvas;
    const src = m.video && m.video.readyState >= 2 ? m.video : m.img?.complete && m.img.naturalWidth ? m.img : null;
    if (!src) return;
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
    const k = c.fit === "cover" ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh);
    const w = sw * k, h = sh * k;
    this.ctx.save();
    this.ctx.globalAlpha = alpha;
    this.ctx.filter = filterCss(c.filters) || "none";
    this.ctx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
    this.ctx.restore();
  }

  private drawText(x: TextItem) {
    const { width: W, height: H } = this.canvas;
    const base = Math.min(W, H);
    const size = Math.round(base * (x.size === "l" ? 0.075 : x.size === "m" ? 0.052 : 0.038));
    this.ctx.save();
    this.ctx.font = `700 ${size}px Figtree, system-ui, sans-serif`;
    this.ctx.textAlign = "center"; this.ctx.textBaseline = "middle";
    const lines = wrapLines(this.ctx, x.text, W * 0.86);
    const lh = size * 1.25;
    const block = lines.length * lh;
    const y0 = x.pos === "top" ? H * 0.1 + lh / 2 : x.pos === "center" ? H / 2 - block / 2 + lh / 2 : H * 0.88 - block + lh / 2;
    lines.forEach((l, i) => {
      const y = y0 + i * lh;
      if (x.style === "box") {
        const tw = this.ctx.measureText(l).width;
        this.ctx.fillStyle = "rgba(10,11,25,.65)";
        this.ctx.fillRect(W / 2 - tw / 2 - size * 0.35, y - lh / 2, tw + size * 0.7, lh);
      } else if (x.style === "outline") {
        this.ctx.lineWidth = Math.max(3, size * 0.14);
        this.ctx.strokeStyle = "rgba(0,0,0,.85)";
        this.ctx.lineJoin = "round";
        this.ctx.strokeText(l, W / 2, y);
      }
      this.ctx.fillStyle = x.color || "#ffffff";
      this.ctx.fillText(l, W / 2, y);
    });
    this.ctx.restore();
  }

  /** Dibuja el fotograma del instante t. */
  draw(t: number) {
    const { width: W, height: H } = this.canvas;
    const p = this.project;
    this.ctx.fillStyle = "#000"; this.ctx.fillRect(0, 0, W, H);
    const hit = clipAt(p, t);
    if (hit) {
      const c = p.clips[hit.index];
      const m = this.media(c);
      if (!this.playing && m.video) {
        const want = c.in + (t - hit.start) * c.speed;
        if (Math.abs(m.video.currentTime - want) > 0.05) m.video.currentTime = want;
      }
      this.drawSource(c, m, 1);
      const len = clipLength(c);
      const next = p.clips[hit.index + 1];
      const left = hit.start + len - t;
      if (next && next.transition === "fade" && left < FADE) {
        const nm = this.media(next);
        if (nm.video && Math.abs(nm.video.currentTime - next.in) > 0.2 && nm.video.paused) nm.video.currentTime = next.in;
        this.drawSource(next, nm, 1 - left / FADE);
      }
    }
    for (const x of p.texts) if (t >= x.start && t < x.end && x.text.trim()) this.drawText(x);
    return hit?.index ?? -1;
  }

  private syncAudio(t: number) {
    for (const a of this.project.audios) {
      const m = this.audio(a);
      if (this.ac && !m.gain) m.gain = this.route(m.el);
      const local = t - a.start;
      const active = local >= 0 && local < a.length;
      if (!active) { if (!m.el.paused) m.el.pause(); continue; }
      let vol = a.volume;
      if (a.fade) vol *= Math.min(1, local / 1.5, (a.length - local) / 1.5);
      if (m.gain) m.gain.gain.value = Math.max(0, vol); else m.el.volume = Math.max(0, Math.min(1, vol));
      const want = a.in + local;
      if (m.el.paused) { m.el.currentTime = want; void m.el.play().catch(() => {}); }
      else if (Math.abs(m.el.currentTime - want) > 0.3) m.el.currentTime = want;
    }
  }

  private enterClip(i: number, t: number) {
    for (const [, m] of this.clipMedia) m.video?.pause();
    const c = this.project.clips[i];
    if (!c) return;
    const m = this.media(c);
    if (m.video) {
      if (this.ac && !m.gain) m.gain = this.route(m.video);
      if (m.gain) m.gain.gain.value = c.volume; else m.video.volume = c.volume;
      m.video.playbackRate = c.speed;
      m.video.currentTime = c.in + (t - clipStart(this.project, i)) * c.speed;
      void m.video.play().catch(() => {});
    }
    this.current = i;
  }

  play(from = this.t) {
    if (this.playing) return;
    if (from >= this.duration - 0.05) from = 0;
    this.ensureAudio();
    this.playing = true;
    this.startedAt = performance.now() / 1000 - from;
    this.current = -1;
    const loop = () => {
      if (!this.playing) return;
      const t = performance.now() / 1000 - this.startedAt;
      this.t = t;
      if (t >= this.duration) { this.pause(); this.t = this.duration; this.onEnd?.(); return; }
      const i = this.draw(t);
      if (i !== this.current) this.enterClip(i, t);
      const hit = clipAt(this.project, t);
      if (hit) {
        const c = this.project.clips[hit.index]; const v = this.clipMedia.get(c.id)?.video;
        const want = c.in + (t - hit.start) * c.speed;
        if (v && !v.paused && Math.abs(v.currentTime - want) > 0.35) v.currentTime = want;
      }
      this.syncAudio(t);
      this.onTick?.(t);
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  pause() {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    for (const [, m] of this.clipMedia) m.video?.pause();
    for (const [, m] of this.audioMedia) m.el.pause();
  }

  seek(t: number) {
    const was = this.playing;
    this.pause();
    this.t = Math.max(0, Math.min(t, this.duration));
    this.draw(this.t);
    this.onTick?.(this.t);
    if (was) this.play(this.t);
  }

  /** Graba el proyecto entero en tiempo real. */
  async record(signal?: AbortSignal): Promise<{ blob: Blob; ext: string }> {
    if (typeof MediaRecorder === "undefined" || !this.canvas.captureStream) throw new Error("view.noRecorder");
    this.ensureAudio();
    for (const c of this.project.clips) { const m = this.media(c); if (m.video && !m.gain) m.gain = this.route(m.video); }
    for (const a of this.project.audios) { const m = this.audio(a); if (!m.gain) m.gain = this.route(m.el); }
    try { this.ctx.getImageData(0, 0, 1, 1); } catch { throw new Error("view.tainted"); }
    const stream = new MediaStream([...this.canvas.captureStream(30).getVideoTracks(), ...(this.dest?.stream.getAudioTracks() ?? [])]);
    const types = ["video/mp4;codecs=avc1,mp4a", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
    const mimeType = types.find((x) => MediaRecorder.isTypeSupported(x)) || "";
    const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise<void>((r) => { rec.onstop = () => r(); });
    const prevEnd = this.onEnd;
    const ended = new Promise<void>((r) => { this.onEnd = () => { prevEnd?.(); r(); }; });
    const aborted = new Promise<void>((r) => signal?.addEventListener("abort", () => r(), { once: true }));
    this.pause(); this.t = 0;
    rec.start(1000);
    this.play(0);
    await Promise.race([ended, aborted]);
    this.pause();
    rec.stop();
    await stopped;
    this.onEnd = prevEnd;
    if (signal?.aborted) throw new DOMException("Cancelado", "AbortError");
    const type = rec.mimeType || mimeType || "video/webm";
    return { blob: new Blob(chunks, { type }), ext: type.includes("mp4") ? "mp4" : "webm" };
  }

  destroy() {
    this.pause();
    for (const [, m] of this.clipMedia) m.video?.removeAttribute("src");
    for (const [, m] of this.audioMedia) m.el.removeAttribute("src");
    void this.ac?.close();
  }
}
