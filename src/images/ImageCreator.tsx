// Creador de imágenes (al estilo de Bing Image Creator):
// describe → 4 imágenes → ábrela en grande → descargar, editar con una frase,
// quitar el fondo, animarla o crear más con el mismo prompt.
import { useEffect, useRef, useState } from "react";
import { ExampleIdeas } from "../Brand";
import { Download, Eraser, Film, Copy, RefreshCw, Sparkles, Wand2, X, Shuffle, ZoomIn, Scissors } from "lucide-react";
import { ApiError, paidGenerate } from "../lib/generate";
import { friendlyError, useI18n, type T } from "../i18n";
import type { Key } from "../i18n/es";
import type { Profile } from "../lib/supabase";

type Creation = { id: string; prompt: string; urls: string[]; kind: "create" | "edit" | "bg" | "upscale"; style: string; aspect: string; at: number };
export type ImagePreset = { key: number; prompt: string; style: string | null; aspect: string; sketch: string | null };
type Props = { loggedIn: boolean; onLogin: () => void; onProfile: (p: Profile) => void; onAnimate: (url: string) => void; onEdit: (url: string) => void; preset?: ImagePreset | null };

const HISTORY_KEY = "somber-image-history";
const STYLES = ["Ninguno", "Cinemático", "Anime", "Acuarela", "Cyberpunk", "Noir", "Digital"] as const;
const ASPECTS = ["1:1", "9:16", "16:9"] as const;

function loadHistory(): Creation[] {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]") as Creation[]; } catch { return []; }
}
function saveHistory(list: Creation[]) {
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 40))); } catch { /* sin espacio */ }
}

function errText(t: T, e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const status = e instanceof ApiError ? e.status : null;
  if (/^(err|view)\.[\w.]+$/.test(msg)) return t(msg as Key, { status: status ?? "" });
  return friendlyError(t, status, msg);
}

/** Descarga un archivo de otro dominio (el atributo download no basta entre dominios). */
async function downloadUrl(url: string, name: string) {
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

const IMG_EXAMPLES = [["ghibli", "ex.2"], ["mecha", "ex.6"], ["acuarela", "brand.exImg"]] as const;

export default function ImageCreator({ loggedIn, onLogin, onProfile, onAnimate, onEdit, preset }: Props) {
  const { t } = useI18n();
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState<(typeof STYLES)[number]>("Ninguno");
  const [aspect, setAspect] = useState<(typeof ASPECTS)[number]>("1:1");
  const [history, setHistory] = useState<Creation[]>(loadHistory);
  const [busy, setBusy] = useState<string>("");
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<{ c: Creation; i: number } | null>(null);
  const [editText, setEditText] = useState("");
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [sketch, setSketch] = useState<string | null>(null);

  // Plantilla de la comunidad: rellena el prompt, estilo, formato y boceto.
  useEffect(() => {
    if (!preset) return;
    setPrompt(preset.prompt);
    setStyle((STYLES as readonly string[]).includes(preset.style || "") ? (preset.style as (typeof STYLES)[number]) : "Ninguno");
    setAspect((ASPECTS as readonly string[]).includes(preset.aspect) ? (preset.aspect as (typeof ASPECTS)[number]) : "1:1");
    setSketch(preset.sketch);
    setNotice("");
  }, [preset?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => saveHistory(history), [history]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  function surprise() {
    const ideas = t("img.surprises").split("|");
    let next = prompt;
    while (next === prompt && ideas.length > 1) next = ideas[Math.floor(Math.random() * ideas.length)];
    setPrompt(next);
    inputRef.current?.focus();
  }

  function add(c: Omit<Creation, "id" | "at">) {
    const item = { ...c, id: crypto.randomUUID(), at: Date.now() };
    setHistory((h) => [item, ...h]);
    return item;
  }

  async function create(text = prompt, st = style, asp = aspect) {
    if (!loggedIn) { onLogin(); return; }
    if (text.trim().length < 3) { setNotice(t("img.needPrompt")); inputRef.current?.focus(); return; }
    setBusy("create"); setNotice("");
    try {
      if (sketch) {
        // Boceto → imagen: el boceto es la base y el prompt dice cómo terminarlo.
        const r = await paidGenerate("edit", { image: sketch, prompt: `${text.trim()}${st !== "Ninguno" ? `. Style: ${st}` : ""}` }, text.trim());
        if (r.profile) onProfile(r.profile);
        add({ prompt: text.trim(), urls: r.urls, kind: "edit", style: st, aspect: asp });
        return;
      }
      const r = await paidGenerate("image", {
        text: text.trim(), aspect: asp, style: st === "Ninguno" ? null : st, anime: st === "Anime", num_images: 4, creator: true,
      }, text.trim());
      if (r.profile) onProfile(r.profile);
      add({ prompt: text.trim(), urls: r.urls, kind: "create", style: st, aspect: asp });
    } catch (e) { setNotice(errText(t, e)); } finally { setBusy(""); }
  }

  async function edit(c: Creation, url: string) {
    if (editText.trim().length < 3) { setNotice(t("img.needEdit")); return; }
    setBusy("edit"); setNotice("");
    try {
      const r = await paidGenerate("edit", { image: url, prompt: editText.trim() }, editText.trim());
      if (r.profile) onProfile(r.profile);
      const item = add({ prompt: `${c.prompt} → ${editText.trim()}`, urls: r.urls, kind: "edit", style: c.style, aspect: c.aspect });
      setEditText("");
      setOpen({ c: item, i: 0 });
    } catch (e) { setNotice(errText(t, e)); } finally { setBusy(""); }
  }

  async function removeBg(c: Creation, url: string) {
    setBusy("bg"); setNotice("");
    try {
      const r = await paidGenerate("bg", { image: url }, `bg: ${c.prompt}`);
      if (r.profile) onProfile(r.profile);
      const item = add({ prompt: c.prompt, urls: [r.url], kind: "bg", style: c.style, aspect: c.aspect });
      setOpen({ c: item, i: 0 });
    } catch (e) { setNotice(errText(t, e)); } finally { setBusy(""); }
  }

  async function upscale(c: Creation, url: string) {
    setBusy("upscale"); setNotice("");
    try {
      const r = await paidGenerate("upscale", { image: url, anime: c.style === "Anime" }, `upscale: ${c.prompt}`);
      if (r.profile) onProfile(r.profile);
      const item = add({ prompt: c.prompt, urls: [r.url], kind: "upscale", style: c.style, aspect: c.aspect });
      setOpen({ c: item, i: 0 });
      setNotice(t("img.upscaled"));
    } catch (e) { setNotice(errText(t, e)); } finally { setBusy(""); }
  }

  const latest = history[0];
  const current = open ? open.c.urls[open.i] : "";

  return (
    <div className="creator">
      <div className="creator-head">
        <h1>{t("img.title")}</h1>
        <p className="muted">{t("img.sub")}</p>
      </div>

      <form className="creator-bar card" onSubmit={(e) => { e.preventDefault(); void create(); }}>
        <textarea
          ref={inputRef}
          value={prompt}
          maxLength={1000}
          rows={2}
          placeholder={t("img.placeholder")}
          aria-label={t("img.placeholder")}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void create(); } }}
        />
        <div className="creator-actions">
          <button type="button" className="ghost sm" onClick={surprise}><Shuffle size={14} aria-hidden /> {t("img.surprise")}</button>
          <button className="btn" disabled={!!busy}>
            {busy === "create" ? t("img.creating") : <><Sparkles size={16} aria-hidden /> {t("img.create")}</>}
          </button>
        </div>
      </form>

      {sketch ? (
        <div className="sketch-chip card">
          <img src={sketch} alt="" />
          <span>{t("img.fromSketch")}</span>
          <button className="ghost sm" onClick={() => setSketch(null)} aria-label={t("img.close")}><X size={14} aria-hidden /></button>
        </div>
      ) : null}

      <div className="creator-options">
        <div className="chips" role="radiogroup" aria-label={t("common.style")}>
          {STYLES.map((s) => (
            <button key={s} type="button" className={style === s ? "on" : ""} onClick={() => setStyle(s)}>
              {s === "Ninguno" ? t("img.noStyle") : t(`style.${s}` as Key)}
            </button>
          ))}
        </div>
        <div className="chips" role="radiogroup" aria-label={t("common.format")}>
          {ASPECTS.map((a) => <button key={a} type="button" className={aspect === a ? "on" : ""} onClick={() => setAspect(a)}>{a}</button>)}
        </div>
        <p className="muted small">{t("img.cost")}</p>
      </div>

      {notice ? <p className="notice">{notice}</p> : null}

      {busy === "create" ? (
        <div className={`creator-grid a${aspect.replace(":", "x")}`}>
          {[0, 1, 2, 3].map((i) => <div key={i} className="creator-tile loading" aria-hidden />)}
        </div>
      ) : latest ? (
        <section>
          <p className="creator-prompt">“{latest.prompt}”</p>
          <div className={`creator-grid a${latest.aspect.replace(":", "x")}${latest.urls.length === 1 ? " single" : ""}`}>
            {latest.urls.map((u, i) => (
              <button key={u} type="button" className={`creator-tile${latest.kind === "bg" ? " checker" : ""}`} onClick={() => setOpen({ c: latest, i })} aria-label={t("img.open")}>
                <img src={u} alt={latest.prompt} loading="lazy" />
              </button>
            ))}
          </div>
        </section>
      ) : (
        <div className="creator-empty card">
          <ExampleIdeas items={IMG_EXAMPLES.map(([f, k]) => ({ img: `${import.meta.env.BASE_URL}gallery/styles/${f}.jpg`, text: t(k) }))} onUse={setPrompt} title={t("img.empty")} />
        </div>
      )}

      {history.length > 1 ? (
        <section>
          <h2>{t("img.history")}</h2>
          <div className="creator-history">
            {history.slice(1).map((c) => (
              <button key={c.id} type="button" className={`creator-hist${c.kind === "bg" ? " checker" : ""}`} onClick={() => setOpen({ c, i: 0 })} title={c.prompt}>
                <img src={c.urls[0]} alt={c.prompt} loading="lazy" />
                {c.urls.length > 1 ? <span className="badge-n">{c.urls.length}</span> : null}
              </button>
            ))}
          </div>
          <p className="muted small">{t("img.historyNote")}</p>
        </section>
      ) : null}

      {open ? (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={open.c.prompt} onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}>
          <div className="lightbox-card">
            <button className="ghost lightbox-close" onClick={() => setOpen(null)} aria-label={t("img.close")}><X size={20} aria-hidden /></button>
            <div className={`lightbox-img${open.c.kind === "bg" ? " checker" : ""}`}>
              <img src={current} alt={open.c.prompt} />
            </div>
            {open.c.urls.length > 1 ? (
              <div className="lightbox-thumbs">
                {open.c.urls.map((u, i) => (
                  <button key={u} className={i === open.i ? "on" : ""} onClick={() => setOpen({ c: open.c, i })} aria-label={`${i + 1}`}><img src={u} alt="" /></button>
                ))}
              </div>
            ) : null}
            <div className="lightbox-side">
              <p className="creator-prompt">“{open.c.prompt}”</p>
              <div className="lightbox-actions">
                <button className="btn" onClick={() => void downloadUrl(current, `somber-${open.c.id.slice(0, 8)}-${open.i + 1}.${open.c.kind === "bg" ? "png" : "jpg"}`)}><Download size={16} aria-hidden /> {t("img.download")}</button>
                <button className="btn-quiet" onClick={() => { setOpen(null); onAnimate(current); }}><Film size={16} aria-hidden /> {t("img.animate")}</button>
                <button className="btn-quiet" disabled={!!busy} onClick={() => void removeBg(open.c, current)}><Eraser size={16} aria-hidden /> {busy === "bg" ? t("img.working") : t("img.removeBg")}</button>
                <button className="btn-quiet" disabled={!!busy || open.c.kind === "upscale"} onClick={() => void upscale(open.c, current)}><ZoomIn size={16} aria-hidden /> {busy === "upscale" ? t("img.working") : t("img.upscale")}</button>
                <button className="btn-quiet" onClick={() => { setOpen(null); onEdit(current); }}><Scissors size={16} aria-hidden /> {t("ed.openInEditor")}</button>
                <button className="btn-quiet" disabled={!!busy} onClick={() => { const c = open.c; setOpen(null); setPrompt(c.prompt.split(" → ")[0]); void create(c.prompt.split(" → ")[0], c.style as (typeof STYLES)[number], c.aspect as (typeof ASPECTS)[number]); }}><RefreshCw size={16} aria-hidden /> {t("img.more")}</button>
                <button className="ghost sm" onClick={() => { void navigator.clipboard?.writeText(open.c.prompt).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}><Copy size={14} aria-hidden /> {copied ? t("img.copied") : t("img.copy")}</button>
              </div>
              <form className="lightbox-edit" onSubmit={(e) => { e.preventDefault(); void edit(open.c, current); }}>
                <label htmlFor="img-edit"><Wand2 size={14} aria-hidden /> {t("img.editLabel")}</label>
                <div className="row">
                  <input id="img-edit" value={editText} maxLength={1000} placeholder={t("img.editPlaceholder")} onChange={(e) => setEditText(e.target.value)} />
                  <button className="btn" disabled={!!busy}>{busy === "edit" ? t("img.working") : t("img.apply")}</button>
                </div>
              </form>
              {notice ? <p className="notice">{notice}</p> : null}
              <p className="muted small">{t("img.editCost")}</p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
