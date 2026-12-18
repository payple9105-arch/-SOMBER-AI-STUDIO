// Efectos de sonido sintetizados en el navegador (sin archivos ni licencias):
// cada uno se «graba» una vez con OfflineAudioContext y se guarda en memoria.
import { SFX_LEN, type SfxId } from "./model";

const RATE = 44100;
const cache = new Map<SfxId, Promise<AudioBuffer>>();

function noise(ctx: BaseAudioContext, secs: number): AudioBufferSourceNode {
  const buf = ctx.createBuffer(1, Math.ceil(secs * ctx.sampleRate), ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  return src;
}

function env(ctx: BaseAudioContext, at: number, attack: number, peak: number, decay: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  return g;
}

function tone(ctx: BaseAudioContext, out: AudioNode, type: OscillatorType, f0: number, f1: number, at: number, len: number, peak: number) {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + len);
  const g = env(ctx, at, 0.005, peak, len);
  o.connect(g).connect(out);
  o.start(at); o.stop(at + len + 0.05);
}

function build(ctx: OfflineAudioContext, id: SfxId) {
  const out = ctx.createDynamicsCompressor();
  out.connect(ctx.destination);
  const len = SFX_LEN[id];
  switch (id) {
    case "whoosh": {
      const n = noise(ctx, len);
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 1.2;
      bp.frequency.setValueAtTime(300, 0); bp.frequency.exponentialRampToValueAtTime(3500, len * 0.55); bp.frequency.exponentialRampToValueAtTime(600, len);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, 0); g.gain.exponentialRampToValueAtTime(0.9, len * 0.5); g.gain.exponentialRampToValueAtTime(0.0001, len);
      n.connect(bp).connect(g).connect(out); n.start(0);
      break;
    }
    case "pop":
      tone(ctx, out, "sine", 900, 180, 0, 0.18, 0.9);
      break;
    case "ding":
      for (const [f, a] of [[1320, 0.5], [2640, 0.18], [3960, 0.08]] as const) tone(ctx, out, "sine", f, f, 0, len, a);
      break;
    case "coin":
      tone(ctx, out, "square", 988, 988, 0, 0.08, 0.25);
      tone(ctx, out, "square", 1319, 1319, 0.08, 0.38, 0.25);
      break;
    case "boom": {
      tone(ctx, out, "sine", 110, 32, 0, len, 1);
      const n = noise(ctx, 0.5);
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 400;
      const g = env(ctx, 0, 0.005, 0.7, 0.45);
      n.connect(lp).connect(g).connect(out); n.start(0);
      break;
    }
    case "riser": {
      const o = ctx.createOscillator(); o.type = "sawtooth";
      o.frequency.setValueAtTime(120, 0); o.frequency.exponentialRampToValueAtTime(1600, len);
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(400, 0); lp.frequency.exponentialRampToValueAtTime(6000, len);
      const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, 0); g.gain.exponentialRampToValueAtTime(0.35, len * 0.95); g.gain.linearRampToValueAtTime(0, len);
      o.connect(lp).connect(g).connect(out); o.start(0); o.stop(len);
      break;
    }
    case "applause": {
      // Muchas palmadas cortas al azar, más densas al principio.
      for (let i = 0; i < 140; i++) {
        const at = Math.pow(Math.random(), 1.4) * (len - 0.3);
        const n = noise(ctx, 0.05);
        const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 900 + Math.random() * 1800; bp.Q.value = 0.8;
        const g = env(ctx, at, 0.002, 0.25 + Math.random() * 0.25, 0.04);
        n.connect(bp).connect(g).connect(out); n.start(at);
      }
      break;
    }
    case "click": {
      const n = noise(ctx, len);
      const hp = ctx.createBiquadFilter(); hp.type = "highpass"; hp.frequency.value = 2000;
      const g = env(ctx, 0, 0.001, 0.8, 0.05);
      n.connect(hp).connect(g).connect(out); n.start(0);
      break;
    }
  }
}

export function sfxBuffer(id: SfxId): Promise<AudioBuffer> {
  let p = cache.get(id);
  if (!p) {
    const ctx = new OfflineAudioContext(1, Math.ceil((SFX_LEN[id] + 0.1) * RATE), RATE);
    build(ctx, id);
    p = ctx.startRendering();
    cache.set(id, p);
  }
  return p;
}

/** Suena una vez (para escucharlo antes de añadirlo). */
let previewCtx: AudioContext | null = null;
export async function previewSfx(id: SfxId) {
  previewCtx ??= new AudioContext();
  await previewCtx.resume();
  const src = previewCtx.createBufferSource();
  src.buffer = await sfxBuffer(id);
  src.connect(previewCtx.destination);
  src.start();
}
