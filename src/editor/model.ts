// Modelo del proyecto del editor (línea de tiempo al estilo CapCut).
export type Aspect = "9:16" | "16:9" | "1:1";

export const TRANSITIONS = ["none", "fade", "slide", "zoom", "wipe", "blur"] as const;
export type Transition = (typeof TRANSITIONS)[number];
export const MOTIONS = ["none", "zoomIn", "zoomOut", "panLeft", "panRight"] as const;
export type Motion = (typeof MOTIONS)[number];
export const TEXT_ANIMS = ["none", "pop", "fade", "slideUp", "typewriter", "bounce"] as const;
export type TextAnim = (typeof TEXT_ANIMS)[number];
export const TEXT_STYLES = ["outline", "box", "plain", "tiktok"] as const;
export type TextStyle = (typeof TEXT_STYLES)[number];

export type Filters = { brightness: number; contrast: number; saturation: number; preset: string };

export type Clip = {
  id: string;
  kind: "video" | "image";
  src: string;
  name: string;
  srcDuration: number; // duración del archivo de vídeo (s)
  in: number; // recorte: inicio dentro del archivo (s)
  out: number; // recorte: fin dentro del archivo (s)
  imageDuration: number; // duración en pantalla de una imagen (s)
  speed: number;
  filters: Filters;
  transition: Transition;
  fit: "cover" | "contain";
  motion?: Motion; // movimiento de cámara (zoom lento / paneo)
  volume: number; // 0..1, audio original del vídeo
};

export type TextItem = {
  id: string;
  text: string;
  start: number;
  end: number;
  pos: "top" | "center" | "bottom";
  size: "s" | "m" | "l";
  style: TextStyle;
  color: string;
  caption: boolean;
  anim?: TextAnim;
};

export type AudioItem = {
  id: string;
  kind: "music" | "voice" | "file";
  src: string;
  name: string;
  start: number; // posición en la línea de tiempo (s)
  in: number; // desde qué segundo del archivo
  length: number; // cuánto suena (s)
  srcDuration: number;
  volume: number;
  fade: boolean;
};

// Capas encima del vídeo: stickers (emoji o etiqueta) y vídeo/imagen pequeño (picture-in-picture).
export const OVERLAY_ANIMS = ["none", "pop", "float", "pulse", "spin", "shake"] as const;
export type OverlayAnim = (typeof OVERLAY_ANIMS)[number];
export const LABELS = ["subscribe", "follow", "new", "link"] as const;
export type LabelId = (typeof LABELS)[number];
export const LABEL_COLORS: Record<LabelId, [string, string]> = {
  subscribe: ["#ff2d55", "#ffffff"], follow: ["#8c7bff", "#ffffff"], new: ["#ffe14d", "#14122e"], link: ["#ffffff", "#14122e"],
};
export type Overlay = {
  id: string;
  kind: "emoji" | "label" | "video" | "image";
  content: string; // el emoji, el texto de la etiqueta o la URL del archivo
  name: string;
  label?: LabelId;
  start: number;
  end: number;
  x: number; // centro, 0..1 del ancho
  y: number; // centro, 0..1 del alto
  size: number; // ancho, fracción del lado corto del lienzo
  rotation: number; // grados
  anim: OverlayAnim;
  shape?: "rect" | "round" | "circle"; // solo vídeo/imagen
  in?: number; // vídeo: desde qué segundo del archivo
  srcDuration?: number;
  volume?: number;
};

// Efectos de sonido: se sintetizan en el navegador, no hay archivos que descargar.
export const SFX = ["whoosh", "pop", "ding", "coin", "boom", "riser", "applause", "click"] as const;
export type SfxId = (typeof SFX)[number];
export const SFX_LEN: Record<SfxId, number> = { whoosh: 0.7, pop: 0.25, ding: 1.4, coin: 0.5, boom: 1.6, riser: 1.8, applause: 2.6, click: 0.08 };
export type SfxItem = { id: string; sfx: SfxId; start: number; volume: number };

export type Project = { aspect: Aspect; clips: Clip[]; texts: TextItem[]; audios: AudioItem[]; overlays?: Overlay[]; sfx?: SfxItem[] };

export const EMOJIS = ["🔥", "😂", "😍", "🤯", "👏", "💯", "✨", "❤️", "👀", "🎉", "👉", "⭐", "😱", "🙌", "💥", "✅"];

export function newOverlay(kind: Overlay["kind"], content: string, name: string, start: number, extra: Partial<Overlay> = {}): Overlay {
  const media = kind === "video" || kind === "image";
  return {
    id: uid(), kind, content, name, start, end: start + (media ? 4 : 3),
    x: media ? 0.72 : 0.5, y: media ? 0.25 : 0.4, size: media ? 0.4 : kind === "label" ? 0.5 : 0.22, rotation: 0,
    anim: media ? "none" : "pop", ...(media ? { shape: "round" as const, in: 0, volume: 0 } : {}), ...extra,
  };
}

/** Escala, giro extra y desplazamiento de una capa en el instante t (animación). */
export function overlayMotion(o: Overlay, t: number): { scale: number; rot: number; dy: number; alpha: number } {
  const local = t - o.start;
  const fadeOut = Math.min(1, (o.end - t) / 0.15);
  switch (o.anim) {
    case "pop": { const q = Math.min(1, local / 0.25); return { scale: 0.3 + 0.7 * easeOut(q) + Math.sin(q * Math.PI) * 0.15, rot: 0, dy: 0, alpha: Math.min(1, local / 0.1) * fadeOut }; }
    case "float": return { scale: 1, rot: Math.sin(local * 2) * 4, dy: Math.sin(local * 2.6) * 0.012, alpha: Math.min(1, local / 0.3) * fadeOut };
    case "pulse": return { scale: 1 + Math.sin(local * 7) * 0.08, rot: 0, dy: 0, alpha: fadeOut };
    case "spin": return { scale: 1, rot: (local * 180) % 360, dy: 0, alpha: fadeOut };
    case "shake": return { scale: 1, rot: Math.sin(local * 40) * 6 * Math.exp(-((local % 1.2) * 3)), dy: 0, alpha: fadeOut };
    default: return { scale: 1, rot: 0, dy: 0, alpha: 1 };
  }
}

export const FILTER_PRESETS: Record<string, string> = {
  "": "",
  Glow: "drop-shadow(0 0 12px rgba(139,124,255,.6))",
  Neon: "hue-rotate(40deg) saturate(1.6)",
  "B/N": "grayscale(1)",
  Vintage: "sepia(.55) contrast(1.05)",
  Frío: "hue-rotate(-15deg) saturate(1.1) brightness(1.02)",
  Cálido: "sepia(.25) saturate(1.3)",
  Blur: "blur(2px)",
};

export const SIZE: Record<Aspect, [number, number]> = { "9:16": [720, 1280], "16:9": [1280, 720], "1:1": [1080, 1080] };
export const FADE = 0.5;

export const uid = () => (crypto.randomUUID?.() ?? String(Math.random()).slice(2));

export function clipLength(c: Clip): number {
  return c.kind === "image" ? c.imageDuration : Math.max(0.1, (c.out - c.in) / c.speed);
}

export function totalLength(p: Project): number {
  const clips = p.clips.reduce((t, c) => t + clipLength(c), 0);
  const audio = p.audios.reduce((m, a) => Math.max(m, a.start + a.length), 0);
  const texts = p.texts.reduce((m, x) => Math.max(m, x.end), 0);
  const layers = (p.overlays || []).reduce((m, o) => Math.max(m, o.end), 0);
  const sfx = (p.sfx || []).reduce((m, x) => Math.max(m, x.start + SFX_LEN[x.sfx]), 0);
  return Math.max(clips, audio, texts, layers, sfx, 0);
}

/** Clip que suena en el instante t, con su inicio en la línea de tiempo. */
export function clipAt(p: Project, t: number): { index: number; start: number } | null {
  let acc = 0;
  for (let i = 0; i < p.clips.length; i++) {
    const len = clipLength(p.clips[i]);
    if (t < acc + len) return { index: i, start: acc };
    acc += len;
  }
  return null;
}

export function clipStart(p: Project, index: number): number {
  return p.clips.slice(0, index).reduce((t, c) => t + clipLength(c), 0);
}

export function filterCss(f: Filters): string {
  const base = `brightness(${f.brightness}%) contrast(${f.contrast}%) saturate(${f.saturation}%)`;
  return `${base} ${FILTER_PRESETS[f.preset] || ""}`.trim();
}

/** Divide el clip en el instante t (de la línea de tiempo). Devuelve el proyecto nuevo o null. */
export function splitAt(p: Project, t: number): Project | null {
  const hit = clipAt(p, t);
  if (!hit) return null;
  const c = p.clips[hit.index];
  const local = t - hit.start;
  if (local < 0.2 || clipLength(c) - local < 0.2) return null;
  let a: Clip, b: Clip;
  if (c.kind === "image") {
    a = { ...c, imageDuration: local };
    b = { ...c, id: uid(), imageDuration: c.imageDuration - local, transition: "none" };
  } else {
    const cut = c.in + local * c.speed;
    a = { ...c, out: cut };
    b = { ...c, id: uid(), in: cut, transition: "none" };
  }
  const clips = [...p.clips];
  clips.splice(hit.index, 1, a, b);
  return { ...p, clips };
}

export function newClip(kind: Clip["kind"], src: string, name: string, srcDuration = 0): Clip {
  return {
    id: uid(), kind, src, name, srcDuration, in: 0, out: kind === "video" ? srcDuration : 0, imageDuration: 3,
    speed: 1, filters: { brightness: 100, contrast: 100, saturation: 100, preset: "" }, transition: "fade",
    fit: "cover", volume: 1, motion: kind === "image" ? "zoomIn" : "none",
  };
}

/** Parte un subtítulo en trozos de pocas palabras, repartiendo el tiempo según lo largo de cada trozo. */
export function chunkCaption(x: TextItem, maxWords = 3): TextItem[] {
  const words = x.text.trim().split(/\s+/).filter(Boolean);
  if (words.length <= maxWords) return [x];
  const groups: string[][] = [];
  for (let i = 0; i < words.length; i += maxWords) groups.push(words.slice(i, i + maxWords));
  // Evita un último trozo de una sola palabra.
  if (groups.length > 1 && groups[groups.length - 1].length === 1 && maxWords > 1) groups[groups.length - 2].push(...groups.pop()!);
  const weight = (g: string[]) => g.join(" ").length + 2;
  const totalW = groups.reduce((n, g) => n + weight(g), 0);
  const dur = x.end - x.start;
  let at = x.start;
  return groups.map((g, i) => {
    const len = i === groups.length - 1 ? x.end - at : (dur * weight(g)) / totalW;
    const piece = { ...x, id: i === 0 ? x.id : uid(), text: g.join(" "), start: at, end: at + len };
    at += len;
    return piece;
  });
}

/** Palabra que se está diciendo en el instante t (reparto por longitud de palabra). */
export function activeWord(words: string[], start: number, end: number, t: number): number {
  const weights = words.map((w) => w.length + 2);
  const total = weights.reduce((a, b) => a + b, 0);
  let acc = start;
  for (let i = 0; i < words.length; i++) {
    acc += ((end - start) * weights[i]) / total;
    if (t < acc) return i;
  }
  return words.length - 1;
}

/** Suavizado (entra rápido, frena al final). */
export const easeOut = (x: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);

// Plantillas de un toque: cambian el estilo de todo el proyecto.
export type TemplateId = "viral" | "cine" | "vlog" | "memories" | "noir" | "energy";
export type Template = {
  id: TemplateId; aspect?: Aspect; transition: Transition; motion: Motion; preset: string;
  imageDuration?: number; captionStyle: TextStyle; captionColor: string; textAnim: TextAnim; musicFade: boolean;
};
export const TEMPLATES: readonly Template[] = [
  { id: "viral", aspect: "9:16", transition: "zoom", motion: "zoomIn", preset: "", imageDuration: 2, captionStyle: "tiktok", captionColor: "#ffffff", textAnim: "pop", musicFade: true },
  { id: "cine", aspect: "16:9", transition: "fade", motion: "panRight", preset: "Frío", imageDuration: 4, captionStyle: "plain", captionColor: "#ffffff", textAnim: "fade", musicFade: true },
  { id: "vlog", transition: "slide", motion: "zoomIn", preset: "Cálido", imageDuration: 3, captionStyle: "box", captionColor: "#ffffff", textAnim: "slideUp", musicFade: true },
  { id: "memories", transition: "blur", motion: "zoomOut", preset: "Vintage", imageDuration: 3.5, captionStyle: "outline", captionColor: "#ffe14d", textAnim: "typewriter", musicFade: true },
  { id: "noir", transition: "fade", motion: "zoomIn", preset: "B/N", imageDuration: 3, captionStyle: "outline", captionColor: "#ffffff", textAnim: "fade", musicFade: true },
  { id: "energy", aspect: "9:16", transition: "wipe", motion: "panLeft", preset: "Neon", imageDuration: 1.5, captionStyle: "tiktok", captionColor: "#ffe14d", textAnim: "bounce", musicFade: false },
];

export function applyTemplate(p: Project, tpl: Template): Project {
  return {
    ...p,
    aspect: tpl.aspect ?? p.aspect,
    clips: p.clips.map((c, i) => ({
      ...c,
      transition: i === 0 ? "none" : tpl.transition,
      motion: c.kind === "image" ? tpl.motion : "none",
      imageDuration: c.kind === "image" && tpl.imageDuration ? tpl.imageDuration : c.imageDuration,
      filters: { ...c.filters, preset: tpl.preset },
    })),
    texts: p.texts.flatMap((x) => {
      if (!x.caption) return [{ ...x, anim: tpl.textAnim }];
      const styled = { ...x, style: tpl.captionStyle, color: tpl.captionColor, anim: tpl.textAnim, size: tpl.captionStyle === "tiktok" ? "m" as const : x.size, pos: tpl.captionStyle === "tiktok" ? "center" as const : "bottom" as const };
      return tpl.captionStyle === "tiktok" ? chunkCaption(styled) : [styled];
    }),
    audios: p.audios.map((a) => (a.kind === "voice" ? a : { ...a, fade: tpl.musicFade })),
  };
}

/** Texto con saltos de línea para que quepa en el ancho dado. */
export function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const test = line ? `${line} ${word}` : word;
      if (ctx.measureText(test).width > maxW && line) { out.push(line); line = word; } else line = test;
    }
    out.push(line);
  }
  return out;
}

/** WAV mono 16-bit (para mandar el audio a transcribir). */
export function encodeWav(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

/** Extrae el tramo [from, to] del audio de un archivo y lo pasa a WAV de 16 kHz mono. */
export async function extractAudio(src: string, from: number, to: number): Promise<Blob | null> {
  const data = await (await fetch(src)).arrayBuffer();
  const ctx = new AudioContext();
  let decoded: AudioBuffer;
  try { decoded = await ctx.decodeAudioData(data); } catch { await ctx.close(); return null; } finally { /* nada */ }
  await ctx.close();
  const start = Math.max(0, from), end = Math.min(decoded.duration, to);
  if (end - start < 0.5) return null;
  const rate = 16000;
  const off = new OfflineAudioContext(1, Math.ceil((end - start) * rate), rate);
  const node = off.createBufferSource();
  node.buffer = decoded;
  node.connect(off.destination);
  node.start(0, start, end - start);
  const rendered = await off.startRendering();
  return encodeWav(rendered.getChannelData(0), rate);
}
