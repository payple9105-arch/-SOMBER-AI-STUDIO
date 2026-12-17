// Modelo del proyecto del editor (línea de tiempo al estilo CapCut).
export type Aspect = "9:16" | "16:9" | "1:1";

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
  transition: "none" | "fade";
  fit: "cover" | "contain";
  volume: number; // 0..1, audio original del vídeo
};

export type TextItem = {
  id: string;
  text: string;
  start: number;
  end: number;
  pos: "top" | "center" | "bottom";
  size: "s" | "m" | "l";
  style: "box" | "outline" | "plain";
  color: string;
  caption: boolean;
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

export type Project = { aspect: Aspect; clips: Clip[]; texts: TextItem[]; audios: AudioItem[] };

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
  return Math.max(clips, audio, texts, 0);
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
    fit: "cover", volume: 1,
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
