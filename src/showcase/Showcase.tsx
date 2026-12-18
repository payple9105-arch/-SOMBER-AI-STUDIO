// Escaparate: portada en vídeo, galería que se mueve, cómo funciona, precios y preguntas.
// Los clips de ejemplo viven en public/showcase; las plantillas en vídeo de la comunidad
// se suman solas a la galería en cuanto alguien publica una.
import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { listTemplates, type Template } from "../lib/community";
import { CAPTION, listShowcase, type ShowcaseItem } from "../lib/showcase";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/es";

const base = import.meta.env.BASE_URL;
export const SHOW_REEL = { src: `${base}showcase/reel.mp4`, poster: `${base}showcase/reel.jpg` };
const clip = (f: string) => `${base}showcase/${f}.mp4`;
const still = (f: string) => `${base}gallery/styles/${f}.jpg`;
const VIDEO_RE = /\.(mp4|webm|mov|m4v)(\?|#|$)/i;

export type ShowMode = "video" | "image" | "story";
export type ShowItem = { id: string; video?: string; poster: string; text: string; mode: ShowMode; author?: string; real?: boolean };

const BUILT_IN: readonly { file: string; mode: ShowMode; key: Key }[] = [
  { file: "cyberpunk", mode: "video", key: "ex.1" },
  { file: "ghibli", mode: "image", key: "ex.2" },
  { file: "shonen", mode: "video", key: "ex.3" },
  { file: "noir", mode: "story", key: "ex.4" },
  { file: "cinematico", mode: "video", key: "ex.5" },
  { file: "mecha", mode: "image", key: "ex.6" },
  { file: "romance", mode: "story", key: "ex.7" },
  { file: "documental", mode: "video", key: "ex.8" },
  { file: "acuarela", mode: "image", key: "show.ex9" },
  { file: "anime", mode: "video", key: "show.ex10" },
];

const reduceMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Vídeo mudo en bucle que solo se reproduce cuando se ve en pantalla. */
export function LoopVideo({ src, poster, className, eager, loop = true, onEnded }: {
  src: string; poster: string; className?: string; eager?: boolean; loop?: boolean; onEnded?: () => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || reduceMotion()) return;
    v.muted = true;
    if (typeof IntersectionObserver === "undefined") { void v.play().catch(() => {}); return; }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) void v.play().catch(() => {});
      else v.pause();
    }, { threshold: 0.2 });
    io.observe(v);
    return () => io.disconnect();
  }, [src]);
  return <video ref={ref} className={className} src={src} poster={poster || undefined} muted loop={loop} onEnded={onEnded}
    playsInline preload={eager ? "auto" : "none"} aria-hidden tabIndex={-1} />;
}

const realText = (x: ShowcaseItem, t: (k: Key) => string) => (x.slot && CAPTION[x.slot] ? t(CAPTION[x.slot]) : x.prompt);

/** Vídeos reales publicados en el escaparate (vacío si aún no hay). */
function useShowcase() {
  const [items, setItems] = useState<ShowcaseItem[]>([]);
  useEffect(() => { let alive = true; void listShowcase().then((x) => { if (alive) setItems(x.filter((i) => i.published)); }); return () => { alive = false; }; }, []);
  return items;
}

/** Portada: si hay al menos 3 vídeos reales, se van encadenando; si no, el vídeo de muestra. */
export function HeroReel() {
  const real = useShowcase();
  const [i, setI] = useState(0);
  if (real.length < 3) return <LoopVideo src={SHOW_REEL.src} poster={SHOW_REEL.poster} className="launch-reel" eager />;
  const cur = real[i % real.length];
  return <LoopVideo key={cur.id} src={cur.video_url} poster={cur.poster_url || SHOW_REEL.poster} className="launch-reel fade-in" eager loop={false}
    onEnded={() => setI((n) => n + 1)} />;
}

function fromTemplate(tp: Template): ShowItem | null {
  const isVid = VIDEO_RE.test(tp.preview_url);
  if (!isVid && tp.kind !== "image" && tp.kind !== "anime") return null;
  return {
    id: tp.id,
    video: isVid ? tp.preview_url : undefined,
    poster: isVid ? (tp.reference_url || "") : tp.preview_url,
    text: tp.title || tp.prompt.slice(0, 80),
    mode: tp.kind === "image" || tp.kind === "sketch" ? "image" : "video",
    author: tp.author_name,
  };
}

/** Explorar: lo más usado de la comunidad (vídeos primero) y después los ejemplos de la casa. */
export function ShowcaseGallery({ onUse, max = 10 }: { onUse: (text: string, mode: ShowMode) => void; max?: number }) {
  const { t } = useI18n();
  const [community, setCommunity] = useState<ShowItem[]>([]);
  const [prompts, setPrompts] = useState<Record<string, string>>({});
  useEffect(() => {
    let alive = true;
    listTemplates({ sort: "popular" })
      .then((rows) => {
        if (!alive) return;
        const items = rows.map(fromTemplate).filter((x): x is ShowItem => !!x);
        items.sort((a, b) => Number(!!b.video) - Number(!!a.video));
        setCommunity(items.slice(0, 8));
        setPrompts(Object.fromEntries(rows.map((r) => [r.id, r.prompt])));
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  const real: ShowItem[] = useShowcase().map((x) => ({ id: x.id, video: x.video_url, poster: x.poster_url || "", text: realText(x, t), mode: x.mode, real: true }));
  const house: ShowItem[] = BUILT_IN.map((b) => ({ id: b.file, video: clip(b.file), poster: still(b.file), text: t(b.key), mode: b.mode }));
  const items = [...real, ...community, ...house].slice(0, max);
  return (
    <div className="show-grid">
      {items.map((it, i) => (
        <button key={it.id} type="button" className={i % 5 === 0 ? "show-card tall" : "show-card"}
          onClick={() => onUse(prompts[it.id] || it.text, it.mode)}>
          {it.video ? <LoopVideo src={it.video} poster={it.poster} /> : <img src={it.poster} alt="" loading="lazy" />}
          <span className="show-mode">{t(`launch.${it.mode}` as Key)}</span>
          <span className="show-text">{it.text}</span>
          {it.real ? <span className="show-real">{t("show.realBadge")}</span> : null}
          {it.author ? <span className="show-by">{t("show.by", { name: it.author })}</span> : null}
          <span className="show-use">{t("launch.use")}</span>
        </button>
      ))}
    </div>
  );
}

const STEPS = [
  { title: "show.step1", text: "show.step1t", file: "cyberpunk" },
  { title: "show.step2", text: "show.step2t", file: "ghibli" },
  { title: "show.step3", text: "show.step3t", file: "documental" },
] as const satisfies readonly { title: Key; text: Key; file: string }[];

const FAQ = [1, 2, 3, 4, 5, 6] as const;

/** Secciones de la portada para quien todavía no tiene cuenta. */
export function LandingSections({ onRegister, onPlans, onLegal, onSupport }: {
  onRegister: () => void; onPlans: () => void;
  onLegal: (target: "Términos" | "Privacidad" | "Cookies") => void; onSupport: () => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState<number | null>(1);
  const plans: [string, string, string, boolean][] = [
    ["Basico", "$4.99", t("plans.credits", { n: 100 }), false],
    ["Pro", "$9.99", t("plans.credits", { n: 500 }), true],
    ["Ultra", "$19.99", t("plans.credits", { n: "1,000" }), false],
  ];
  return (
    <div className="landing">
      <section className="land-steps" aria-labelledby="land-how">
        <h2 id="land-how">{t("show.howTitle")}</h2>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <LoopVideo src={clip(s.file)} poster={still(s.file)} />
              <div>
                <span className="land-num" aria-hidden>{i + 1}</span>
                <strong>{t(s.title)}</strong>
                <p>{t(s.text)}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="land-price" aria-labelledby="land-price">
        <div className="land-price-copy">
          <h2 id="land-price">{t("show.priceTitle")}</h2>
          <p className="muted">{t("show.priceText")}</p>
          <button type="button" className="btn" onClick={onRegister}>{t("show.cta")}</button>
        </div>
        <div className="land-plans">
          <div className="land-plan free">
            <span>{t("plans.free")}</span>
            <strong>$0</strong>
            <small>{t("show.freeCredits", { n: 20 })}</small>
          </div>
          {plans.map(([name, price, credits, pop]) => (
            <button key={name} type="button" className={pop ? "land-plan pop" : "land-plan"} onClick={onPlans}>
              <span>{name}{pop ? <em>{t("plans.popular")}</em> : null}</span>
              <strong>{price}<small>{t("plans.month")}</small></strong>
              <small>{credits}</small>
            </button>
          ))}
        </div>
      </section>

      <section className="land-faq" aria-labelledby="land-faq">
        <h2 id="land-faq">{t("show.faqTitle")}</h2>
        {FAQ.map((n) => {
          const on = open === n;
          return (
            <div key={n} className={on ? "faq on" : "faq"}>
              <button type="button" aria-expanded={on} aria-controls={`faq-${n}`} id={`faq-q-${n}`} onClick={() => setOpen(on ? null : n)}>
                {t(`show.q${n}` as Key)}<ChevronDown size={18} aria-hidden />
              </button>
              <div id={`faq-${n}`} role="region" aria-labelledby={`faq-q-${n}`} hidden={!on}><p>{t(`show.a${n}` as Key)}</p></div>
            </div>
          );
        })}
      </section>

      <section className="land-end">
        <LoopVideo src={clip("shonen")} poster={still("shonen")} className="land-end-bg" />
        <div>
          <h2>{t("show.endTitle")}</h2>
          <button type="button" className="btn lg" onClick={onRegister}>{t("show.cta")}</button>
        </div>
      </section>

      <footer className="land-foot">
        <span>© {new Date().getFullYear()} Somber AI Studio</span>
        <nav aria-label={t("show.legal")}>
          <button type="button" className="link" onClick={() => onLegal("Términos")}>{t("account.terms")}</button>
          <button type="button" className="link" onClick={() => onLegal("Privacidad")}>{t("account.privacy")}</button>
          <button type="button" className="link" onClick={() => onLegal("Cookies")}>{t("show.cookies")}</button>
          <button type="button" className="link" onClick={onSupport}>{t("show.support")}</button>
        </nav>
      </footer>
    </div>
  );
}
