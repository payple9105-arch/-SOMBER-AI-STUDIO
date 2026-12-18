import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "./i18n";
import type { Key } from "./i18n/es";

/* Marca de SOMBER: un botón de «play» cortado en dos, porque la app crea
   vídeo (play) y lo edita (el corte). Degradado violeta → cian. */
export function LogoMark({ size = 34, className = "" }: { size?: number; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg className={`logo-mark ${className}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden focusable="false">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#a796ff" />
          <stop offset="1" stopColor="#7a63ff" />
        </linearGradient>
        <linearGradient id={`${id}b`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5fb4ff" />
          <stop offset="1" stopColor="#49d3e8" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="9" fill="#0b0d1d" />
      <path d="M8.5 6.2 25 15.1H8.5Z" fill={`url(#${id}a)`} />
      <path d="M10.6 17 27 17 10.6 25.8Z" fill={`url(#${id}b)`} />
    </svg>
  );
}

export function Wordmark({ sub = true }: { sub?: boolean }) {
  return (
    <span className="wordmark">
      <strong>Somber</strong>
      {sub ? <small>AI Studio</small> : null}
    </span>
  );
}

const STEPS: Key[] = ["brand.step1", "brand.step2", "brand.step3", "brand.step4"];

/* Pantalla de espera mientras la IA trabaja: el logo se «une» y se vuelve a
   cortar, un mensaje que avanza por fases y el tiempo que lleva. */
export function GenLoader({ title, hint, stepEvery = 9 }: { title?: string; hint?: string; stepEvery?: number }) {
  const { t } = useI18n();
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const iv = window.setInterval(() => setSecs(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => window.clearInterval(iv);
  }, []);
  const step = Math.min(STEPS.length - 1, Math.floor(secs / stepEvery));
  const mm = Math.floor(secs / 60);
  const ss = String(secs % 60).padStart(2, "0");
  return (
    <div className="gen-loader" role="status" aria-live="polite">
      <div className="gen-orb" aria-hidden>
        <span className="gen-ring" />
        <LogoMark size={56} className="gen-mark" />
      </div>
      <strong className="gen-title">{title || t("brand.creating")}</strong>
      <p className="gen-step" key={step}>{t(STEPS[step])}</p>
      <div className="gen-bar" aria-hidden><span style={{ width: `${Math.min(92, 8 + secs * 1.4)}%` }} /></div>
      <small className="gen-meta">{mm}:{ss} · {hint || t("create.working")}</small>
    </div>
  );
}

export type Example = { img: string; text: string };

/* Pantalla vacía con ejemplos: en vez de «el resultado aparecerá aquí»,
   enseña lo que se puede crear y deja usar la idea con un toque. */
export function ExampleIdeas({ items, onUse, title }: { items: readonly Example[]; onUse: (text: string) => void; title?: string }) {
  const { t } = useI18n();
  const [i, setI] = useState(0);
  const ex = items[i % items.length];
  if (!ex) return null;
  return (
    <div className="ex-empty">
      <p className="ex-title">{title || t("brand.exTitle")}</p>
      <figure className="ex-hero">
        <img src={ex.img} alt="" />
        <figcaption>“{ex.text}”</figcaption>
      </figure>
      <div className="ex-actions">
        <button type="button" className="btn" onClick={() => onUse(ex.text)}>{t("brand.useIdea")}</button>
        {items.length > 1 ? <button type="button" className="btn-quiet" onClick={() => setI((n) => n + 1)}>{t("brand.another")}</button> : null}
      </div>
      {items.length > 1 ? (
        <div className="ex-dots" aria-hidden>{items.map((_, n) => <span key={n} className={n === i % items.length ? "on" : ""} />)}</div>
      ) : null}
    </div>
  );
}

const CONFETTI_COLORS = ["#8c7bff", "#a796ff", "#5fb4ff", "#49d3e8", "#ffffff", "#ffd36e"];

/* Confeti cuando el usuario gana créditos. Cada vez que `burst.id` cambia
   se lanza una ráfaga. No se muestra si el sistema pide menos movimiento. */
export function CreditBurst({ burst }: { burst: { id: number; amount: number } | null }) {
  const { t } = useI18n();
  const ref = useRef<HTMLCanvasElement>(null);
  const [toast, setToast] = useState<number | null>(null);
  useEffect(() => {
    if (!burst) return;
    setToast(burst.amount);
    const hide = window.setTimeout(() => setToast(null), 3200);
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const cv = ref.current;
    const ctx = cv?.getContext("2d");
    if (reduce || !cv || !ctx) return () => window.clearTimeout(hide);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth, h = window.innerHeight;
    cv.width = w * dpr; cv.height = h * dpr;
    ctx.scale(dpr, dpr);
    const parts = Array.from({ length: 140 }, () => {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
      const v = 7 + Math.random() * 9;
      return {
        x: w / 2 + (Math.random() - 0.5) * 80, y: h * 0.62,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.35,
        s: 5 + Math.random() * 6, c: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
      };
    });
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const el = now - t0;
      ctx.clearRect(0, 0, w, h);
      ctx.globalAlpha = Math.max(0, 1 - Math.max(0, el - 1600) / 900);
      for (const p of parts) {
        p.vy += 0.28; p.vx *= 0.985; p.vy *= 0.985;
        p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c; ctx.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2);
        ctx.restore();
      }
      if (el < 2500) raf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, w, h);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(hide); ctx.clearRect(0, 0, w, h); };
  }, [burst]);
  return (
    <>
      <canvas ref={ref} className="confetti" aria-hidden />
      {toast !== null ? <div className="credit-toast" role="status">{t("brand.gotCredits", { n: toast })}</div> : null}
    </>
  );
}
