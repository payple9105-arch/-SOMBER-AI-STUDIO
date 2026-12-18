// Motor del editor: dibuja la línea de tiempo en un <canvas>, mezcla el audio
// (vídeos, música y locuciones) y graba el resultado con MediaRecorder.
import { FADE, LABEL_COLORS, SFX_LEN, SIZE, activeWord, clipAt, clipLength, clipStart, easeOut, filterCss, overlayMotion, totalLength, wrapLines, type AudioItem, type Clip, type Overlay, type Project, type SfxId, type TextItem } from "./model";
import { sfxBuffer } from "./sfx";

/** Cómo se pinta un clip en este fotograma (movimiento + transición). */
type Look = { alpha?: number; scale?: number; dx?: number; reveal?: number; blur?: number; motion?: number };

type ClipMedia = { video?: HTMLVideoElement; img?: HTMLImageElement; gain?: GainNode };
type AudioMedia = { el: HTMLAudioElement; gain?: GainNode };

export class EditorEngine {
  private ctx: CanvasRenderingContext2D;
  private clipMedia = new Map<string, ClipMedia>();
  private audioMedia = new Map<string, AudioMedia>();
  private layerMedia = new Map<string, ClipMedia>();
  private sfxBuf = new Map<SfxId, AudioBuffer>();
  private sfxPlayed = new Set<string>();
  private sfxLive: AudioBufferSourceNode[] = [];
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
    for (const o of p.overlays || []) if (o.kind === "video" || o.kind === "image") this.layer(o);
    for (const x of p.sfx || []) if (!this.sfxBuf.has(x.sfx)) void sfxBuffer(x.sfx).then((b) => this.sfxBuf.set(x.sfx, b)).catch(() => {});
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

  private layer(o: Overlay): ClipMedia {
    let m = this.layerMedia.get(o.id);
    if (!m) {
      m = {};
      if (o.kind === "video") {
        const v = document.createElement("video");
        v.crossOrigin = "anonymous"; v.playsInline = true; v.preload = "auto"; v.muted = false; v.src = o.content;
        v.onloadeddata = () => { if (!this.playing) this.draw(this.t); };
        v.onseeked = () => { if (!this.playing) this.draw(this.t); };
        m.video = v;
      } else {
        const img = new Image();
        img.crossOrigin = "anonymous"; img.src = o.content;
        img.onload = () => { if (!this.playing) this.draw(this.t); };
        m.img = img;
      }
      this.layerMedia.set(o.id, m);
    }
    if (m.video && m.video.src !== o.content) m.video.src = o.content;
    if (m.img && m.img.src !== o.content) m.img.src = o.content;
    return m;
  }

  /** Caja de una capa en el lienzo (px), para dibujarla y para tocarla y moverla. */
  overlayBox(o: Overlay, t = this.t): { cx: number; cy: number; w: number; h: number; rot: number; scale: number; alpha: number } {
    const { width: W, height: H } = this.canvas;
    const mo = overlayMotion(o, t);
    const w = o.size * Math.min(W, H);
    let h = w;
    if (o.kind === "label") h = w * 0.26;
    else if (o.kind === "video" || o.kind === "image") {
      const m = this.layerMedia.get(o.id);
      const sw = m?.video?.videoWidth || m?.img?.naturalWidth || 16, sh = m?.video?.videoHeight || m?.img?.naturalHeight || 9;
      h = o.shape === "circle" ? w : (w * sh) / sw;
    }
    return { cx: o.x * W, cy: (o.y + mo.dy) * H, w, h, rot: o.rotation + mo.rot, scale: mo.scale, alpha: mo.alpha };
  }

  private drawOverlay(o: Overlay, t: number) {
    const b = this.overlayBox(o, t);
    const c = this.ctx;
    c.save();
    c.globalAlpha = Math.max(0, Math.min(1, b.alpha));
    c.translate(b.cx, b.cy);
    c.rotate((b.rot * Math.PI) / 180);
    c.scale(b.scale, b.scale);
    const { w, h } = b;
    if (o.kind === "emoji") {
      c.font = `${Math.round(w * 0.86)}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      c.textAlign = "center"; c.textBaseline = "middle";
      c.shadowColor = "rgba(0,0,0,.35)"; c.shadowBlur = w * 0.06; c.shadowOffsetY = w * 0.02;
      c.fillText(o.content, 0, h * 0.04);
    } else if (o.kind === "label") {
      const [bg, fg] = LABEL_COLORS[o.label || "follow"];
      c.shadowColor = "rgba(0,0,0,.4)"; c.shadowBlur = h * 0.3; c.shadowOffsetY = h * 0.08;
      c.fillStyle = bg;
      c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, h / 2); c.fill();
      c.shadowColor = "transparent";
      let fs = h * 0.5;
      c.font = `900 ${fs}px Figtree, system-ui, sans-serif`;
      const tw = c.measureText(o.content).width;
      if (tw > w * 0.84) { fs *= (w * 0.84) / tw; c.font = `900 ${fs}px Figtree, system-ui, sans-serif`; }
      c.fillStyle = fg; c.textAlign = "center"; c.textBaseline = "middle";
      c.fillText(o.content, 0, h * 0.03);
    } else {
      const m = this.layer(o);
      const src = m.video && m.video.readyState >= 2 ? m.video : m.img?.complete && m.img.naturalWidth ? m.img : null;
      c.beginPath();
      if (o.shape === "circle") c.arc(0, 0, w / 2, 0, Math.PI * 2);
      else c.roundRect(-w / 2, -h / 2, w, h, o.shape === "round" ? w * 0.07 : 0);
      c.save();
      c.shadowColor = "rgba(0,0,0,.45)"; c.shadowBlur = w * 0.06; c.fillStyle = "#000"; c.fill();
      c.restore();
      c.save();
      c.clip();
      if (src) {
        const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
        const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
        const k = Math.max(w / sw, h / sh);
        c.drawImage(src, (-sw * k) / 2, (-sh * k) / 2, sw * k, sh * k);
      }
      c.restore();
      c.lineWidth = Math.max(2, w * 0.012); c.strokeStyle = "rgba(255,255,255,.92)"; c.stroke();
    }
    c.restore();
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

  private drawSource(c: Clip, m: ClipMedia, look: Look = {}) {
    const { width: W, height: H } = this.canvas;
    const src = m.video && m.video.readyState >= 2 ? m.video : m.img?.complete && m.img.naturalWidth ? m.img : null;
    if (!src) return;
    const sw = src instanceof HTMLVideoElement ? src.videoWidth : src.naturalWidth;
    const sh = src instanceof HTMLVideoElement ? src.videoHeight : src.naturalHeight;
    if (!sw || !sh) return;
    const k = c.fit === "cover" ? Math.max(W / sw, H / sh) : Math.min(W / sw, H / sh);
    const w = sw * k, h = sh * k;
    // Movimiento de cámara (zoom lento / paneo) a lo largo del clip.
    const prog = Math.max(0, Math.min(1, look.motion ?? 0));
    let ms = 1, mdx = 0;
    switch (c.motion) {
      case "zoomIn": ms = 1 + 0.14 * prog; break;
      case "zoomOut": ms = 1.14 - 0.14 * prog; break;
      case "panLeft": ms = 1.15; mdx = W * 0.06 * (1 - 2 * prog); break;
      case "panRight": ms = 1.15; mdx = -W * 0.06 * (1 - 2 * prog); break;
      default: break;
    }
    const scale = ms * (look.scale ?? 1);
    this.ctx.save();
    if (look.reveal !== undefined && look.reveal < 1) {
      this.ctx.beginPath(); this.ctx.rect(0, 0, W * Math.max(0, look.reveal), H); this.ctx.clip();
    }
    this.ctx.globalAlpha = Math.max(0, Math.min(1, look.alpha ?? 1));
    const blur = look.blur ? ` blur(${look.blur.toFixed(1)}px)` : "";
    this.ctx.filter = `${filterCss(c.filters)}${blur}`.trim() || "none";
    this.ctx.translate(W / 2 + (look.dx ?? 0), H / 2);
    this.ctx.scale(scale, scale);
    this.ctx.drawImage(src, -w / 2 + mdx / scale, -h / 2, w, h);
    this.ctx.restore();
  }

  private drawText(x: TextItem, t: number) {
    const { width: W, height: H } = this.canvas;
    const base = Math.min(W, H);
    const tiktok = x.style === "tiktok";
    const size = Math.round(base * (x.size === "l" ? 0.075 : x.size === "m" ? (tiktok ? 0.07 : 0.052) : (tiktok ? 0.058 : 0.038)));
    const local = t - x.start, dur = x.end - x.start;
    let alpha = 1, dy = 0, sc = 1, text = tiktok ? x.text.toUpperCase() : x.text;
    switch (x.anim) {
      case "pop": { const q = Math.min(1, local / 0.22); sc = 0.55 + 0.45 * easeOut(q) + Math.sin(q * Math.PI) * 0.08; alpha = Math.min(1, local / 0.12); break; }
      case "fade": alpha = Math.min(1, local / 0.4, (x.end - t) / 0.3); break;
      case "slideUp": { const q = easeOut(local / 0.4); dy = (1 - q) * size * 1.6; alpha = q; break; }
      case "typewriter": { const n = Math.ceil(text.length * Math.min(1, local / Math.max(0.3, Math.min(1.4, dur * 0.6)))); text = text.slice(0, n); break; }
      case "bounce": dy = -Math.abs(Math.sin(local * 9)) * size * 0.35 * Math.exp(-local * 3.5); break;
      default: break;
    }
    if (!text) return;
    this.ctx.save();
    this.ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    this.ctx.font = `${tiktok ? 900 : 700} ${size}px Figtree, system-ui, sans-serif`;
    this.ctx.textAlign = "center"; this.ctx.textBaseline = "middle";
    const lines = wrapLines(this.ctx, text, W * 0.86);
    const lh = size * (tiktok ? 1.15 : 1.25);
    const block = lines.length * lh;
    const y0 = (x.pos === "top" ? H * 0.1 + lh / 2 : x.pos === "center" ? H / 2 - block / 2 + lh / 2 : H * 0.88 - block + lh / 2) + dy;
    if (sc !== 1) {
      const cy = y0 + block / 2 - lh / 2;
      this.ctx.translate(W / 2, cy); this.ctx.scale(sc, sc); this.ctx.translate(-W / 2, -cy);
    }
    this.ctx.lineJoin = "round";
    if (tiktok) {
      // Subtítulo estilo TikTok: palabra a palabra, la que suena resaltada.
      const on = activeWord(x.text.split(/\s+/).filter(Boolean), x.start, x.end, t);
      const hi = x.color && x.color.toLowerCase() !== "#ffffff" ? x.color : "#ffe14d";
      const space = this.ctx.measureText(" ").width;
      let wi = 0;
      this.ctx.textAlign = "left";
      lines.forEach((l, li) => {
        const lw = l.split(" ").filter(Boolean);
        const total = lw.reduce((n, w) => n + this.ctx.measureText(w).width, 0) + space * (lw.length - 1);
        let cx = W / 2 - total / 2;
        const y = y0 + li * lh;
        for (const w of lw) {
          const ww = this.ctx.measureText(w).width;
          this.ctx.lineWidth = Math.max(4, size * 0.2);
          this.ctx.strokeStyle = "#000";
          this.ctx.strokeText(w, cx, y);
          this.ctx.fillStyle = wi === on ? hi : "#ffffff";
          this.ctx.fillText(w, cx, y);
          cx += ww + space; wi++;
        }
      });
      this.ctx.restore();
      return;
    }
    lines.forEach((l, i) => {
      const y = y0 + i * lh;
      if (x.style === "box") {
        const tw = this.ctx.measureText(l).width;
        this.ctx.fillStyle = "rgba(10,11,25,.65)";
        this.ctx.fillRect(W / 2 - tw / 2 - size * 0.35, y - lh / 2, tw + size * 0.7, lh);
      } else if (x.style === "outline") {
        this.ctx.lineWidth = Math.max(3, size * 0.14);
        this.ctx.strokeStyle = "rgba(0,0,0,.85)";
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
      const len = clipLength(c);
      const next = p.clips[hit.index + 1];
      const left = hit.start + len - t;
      const tr = next && next.transition && next.transition !== "none" && left < FADE ? next.transition : "none";
      const q = tr === "none" ? 0 : easeOut(1 - left / FADE);
      const motion = (t - hit.start) / len;
      const out: Look = { motion };
      const inc: Look = { motion: 0 };
      switch (tr) {
        case "fade": inc.alpha = q; break;
        case "slide": out.dx = -W * q; inc.dx = W * (1 - q); break;
        case "zoom": out.scale = 1 + 0.25 * q; out.alpha = 1 - q; inc.scale = 1.3 - 0.3 * q; inc.alpha = q; break;
        case "wipe": inc.reveal = q; break;
        case "blur": out.blur = 14 * q; inc.blur = 14 * (1 - q); inc.alpha = q; break;
        default: break;
      }
      this.drawSource(c, m, out);
      if (tr !== "none" && next) {
        const nm = this.media(next);
        if (nm.video && Math.abs(nm.video.currentTime - next.in) > 0.2 && nm.video.paused) nm.video.currentTime = next.in;
        this.drawSource(next, nm, inc);
      }
    }
    const layers = (p.overlays || []).filter((o) => t >= o.start && t < o.end);
    for (const o of layers) {
      if (o.kind !== "video" && o.kind !== "image") continue;
      const m = this.layer(o);
      if (!this.playing && m.video) {
        const want = (o.in || 0) + (t - o.start);
        if (Math.abs(m.video.currentTime - want) > 0.05) m.video.currentTime = Math.min(want, Math.max(0, (m.video.duration || want) - 0.05));
      }
      this.drawOverlay(o, t);
    }
    for (const x of p.texts) if (t >= x.start && t < x.end && x.text.trim()) this.drawText(x, t);
    for (const o of layers) if (o.kind === "emoji" || o.kind === "label") this.drawOverlay(o, t);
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

  private syncLayers(t: number) {
    for (const o of this.project.overlays || []) {
      if (o.kind !== "video") continue;
      const m = this.layer(o); const v = m.video!;
      const local = t - o.start;
      if (local < 0 || t >= o.end) { if (!v.paused) v.pause(); continue; }
      if (this.ac && !m.gain) m.gain = this.route(v);
      const vol = o.volume ?? 0;
      if (m.gain) m.gain.gain.value = vol; else v.volume = vol;
      const want = (o.in || 0) + local;
      if (v.paused) { if (!v.ended) { v.currentTime = want; void v.play().catch(() => {}); } }
      else if (Math.abs(v.currentTime - want) > 0.35) v.currentTime = want;
    }
  }

  private syncSfx(t: number) {
    if (!this.ac) return;
    for (const x of this.project.sfx || []) {
      const local = t - x.start;
      if (local < 0 || local >= SFX_LEN[x.sfx] || this.sfxPlayed.has(x.id)) continue;
      const buf = this.sfxBuf.get(x.sfx);
      if (!buf) continue;
      this.sfxPlayed.add(x.id);
      const src = this.ac.createBufferSource();
      src.buffer = buf;
      const g = this.ac.createGain(); g.gain.value = x.volume;
      src.connect(g); g.connect(this.ac.destination); if (this.dest) g.connect(this.dest);
      src.start(0, local);
      src.onended = () => { this.sfxLive = this.sfxLive.filter((s) => s !== src); };
      this.sfxLive.push(src);
    }
  }

  private stopSfx() {
    for (const s of this.sfxLive) { try { s.stop(); } catch { /* ya parado */ } }
    this.sfxLive = []; this.sfxPlayed.clear();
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
      this.syncLayers(t);
      this.syncSfx(t);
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
    for (const [, m] of this.layerMedia) m.video?.pause();
    this.stopSfx();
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
    for (const o of this.project.overlays || []) if (o.kind === "video") { const m = this.layer(o); if (m.video && !m.gain) m.gain = this.route(m.video); }
    await Promise.all((this.project.sfx || []).map(async (x) => { this.sfxBuf.set(x.sfx, await sfxBuffer(x.sfx)); }));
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
    for (const [, m] of this.layerMedia) m.video?.removeAttribute("src");
    void this.ac?.close();
  }
}
