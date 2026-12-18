// Biblioteca: todo lo que el usuario ha creado, con favoritos y acciones
// (repetir, cambiar la idea, alargar un vídeo, abrir en el editor, descargar, quitar).
import { useEffect, useState } from "react";
import { AudioLines, Clapperboard, Download, EyeOff, Film, Heart, Image as ImageIcon, Pencil, RefreshCw, StretchHorizontal, X } from "lucide-react";
import { listLibrary, updateJob, type JobRow, type LibFilter, type Profile } from "../lib/supabase";
import { listProjects, uploadToBucket, type CloudProject } from "../lib/projects";
import { paidGenerate, type PaidKind } from "../lib/generate";
import { MAX_RUNNING, runningCount, useQueue } from "../lib/queue";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/es";
import { communityError } from "../community/errors";
import type { InboxItem } from "../editor/VideoEditor";

export type MainKind = "video" | "anime" | "anime_image" | "i2v";
export type Again = { text: string; style: string; aspect: string; duration: number; image?: string; extendOf?: { id: string; url: string } };

type Props = {
  loggedIn: boolean;
  onLogin: () => void;
  onProfile: (p: Profile) => void;
  /** Lanza de nuevo una creación de las pantallas principales. */
  onRepeat: (kind: MainKind, again: Again) => Promise<boolean>;
  /** Abre la herramienta con la idea y los ajustes puestos, para cambiarlos. */
  onEditIdea: (job: JobRow, kind: string) => void;
  toEditor: (items: InboxItem[]) => void;
  onOpenProject: (id: string) => void;
};

const MAIN: readonly string[] = ["video", "anime", "anime_image", "i2v"];
const PAID: readonly string[] = ["image", "edit", "bg", "upscale", "voice", "music", "avatar", "dub"];
const VIDEO_KINDS: readonly string[] = ["video", "anime", "i2v", "avatar", "dub"];
const AUDIO_KINDS: readonly string[] = ["voice", "music"];
const isImg = (u: string) => /\.(png|jpe?g|webp|gif)(\?|$)/i.test(u);

/** Tipo de una creación; las antiguas no lo guardaban y se deduce del archivo. */
export function jobKind(j: JobRow): string {
  if (j.kind) return j.kind;
  return j.video_url && isImg(j.video_url) ? "anime_image" : "video";
}
const mediaOf = (k: string, url: string) => (AUDIO_KINDS.includes(k) ? "audio" : VIDEO_KINDS.includes(k) && !isImg(url) ? "video" : "image");

async function save(url: string, name: string) {
  try {
    const blob = await (await fetch(url)).blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch { window.open(url, "_blank", "noopener"); }
}

/** Último fotograma de un vídeo, como JPG (para continuarlo). */
function lastFrame(url: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.crossOrigin = "anonymous"; v.muted = true; v.playsInline = true; v.preload = "auto";
    const fail = () => reject(new Error("lib.frameFail"));
    v.onerror = fail;
    v.onloadedmetadata = () => { v.currentTime = Math.max(0, v.duration - 0.06); };
    v.onseeked = () => {
      try {
        const c = document.createElement("canvas");
        c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext("2d")!.drawImage(v, 0, 0);
        c.toBlob((b) => (b ? resolve(b) : fail()), "image/jpeg", 0.92);
      } catch { fail(); }
    };
    v.src = url;
  });
}

export default function Library({ loggedIn, onLogin, onProfile, onRepeat, onEditIdea, toEditor, onOpenProject }: Props) {
  const { t, lang } = useI18n();
  const err = (e: unknown) => communityError(t, e);
  const [filter, setFilter] = useState<LibFilter | "edits">("all");
  const [items, setItems] = useState<JobRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [projects, setProjects] = useState<CloudProject[] | null>(null);
  const [open, setOpen] = useState<JobRow | null>(null);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const queue = useQueue();
  const doneCount = queue.filter((x) => x.status === "done").length;

  async function load(f = filter, append = false) {
    if (!loggedIn) return;
    if (f === "edits") {
      try { setProjects(await listProjects()); } catch (e) { setNotice(err(e)); setProjects([]); }
      return;
    }
    try {
      const before = append && items?.length ? items[items.length - 1].created_at : undefined;
      const rows = await listLibrary(f, before);
      setItems((l) => (append ? [...(l || []), ...rows] : rows));
      setMore(rows.length === 24);
    } catch (e) { setNotice(err(e)); if (!append) setItems([]); }
  }
  useEffect(() => { setItems(null); void load(filter); }, [filter, loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps
  // Cuando termina algo de la cola, aparece aquí sin recargar.
  useEffect(() => { if (doneCount && filter !== "edits") void load(filter); }, [doneCount]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (id: string, p: Partial<JobRow>) => {
    setItems((l) => (l || []).map((x) => (x.id === id ? { ...x, ...p } : x)));
    setOpen((o) => (o && o.id === id ? { ...o, ...p } : o));
  };

  async function toggleFav(j: JobRow) {
    const fav = !j.favorite;
    patch(j.id, { favorite: fav });
    try { await updateJob(j.id, { favorite: fav }); if (!fav && filter === "fav") setItems((l) => (l || []).filter((x) => x.id !== j.id)); }
    catch (e) { patch(j.id, { favorite: !fav }); setNotice(err(e)); }
  }

  async function hide(j: JobRow) {
    if (!window.confirm(t("lib.confirmHide"))) return;
    try {
      await updateJob(j.id, { hidden: true });
      setItems((l) => (l || []).filter((x) => x.id !== j.id)); setOpen(null);
    } catch (e) { setNotice(err(e)); }
  }

  const params = (j: JobRow) => (j.params || {}) as Record<string, unknown>;
  const mainAgain = (j: JobRow): Again => {
    const p = params(j);
    return {
      text: j.prompt, style: String(p.style ?? j.style ?? "Cine"), aspect: String(p.aspect ?? j.aspect ?? "9:16"),
      duration: Number(p.duration ?? 5) || 5, image: typeof p.image === "string" ? p.image : undefined,
    };
  };
  const canRepeat = (j: JobRow) => {
    const k = jobKind(j);
    if (MAIN.includes(k)) return k !== "i2v" || !!mainAgain(j).image;
    return PAID.includes(k) && !!params(j).body;
  };

  async function repeat(j: JobRow) {
    if (runningCount() >= MAX_RUNNING) { setNotice(t("lib.queueFull", { n: MAX_RUNNING })); return; }
    const k = jobKind(j);
    setNotice("");
    if (MAIN.includes(k)) {
      if (await onRepeat(k as MainKind, mainAgain(j))) setNotice(t("lib.queued"));
      return;
    }
    const p = params(j);
    setNotice(t("lib.queued"));
    // No se espera: la cola avisa cuando esté y aparece aquí.
    void paidGenerate(k as PaidKind, p.body as Record<string, unknown>, j.prompt, undefined, Number(p.amount) || 1)
      .then((r) => { if (r.profile) onProfile(r.profile); })
      .catch((e) => setNotice(err(e)));
  }

  async function extend(j: JobRow) {
    if (runningCount() >= MAX_RUNNING) { setNotice(t("lib.queueFull", { n: MAX_RUNNING })); return; }
    if (!j.video_url) return;
    setBusy(j.id); setNotice(t("lib.extending"));
    try {
      const frame = await lastFrame(j.video_url);
      const image = await uploadToBucket("media", frame, "frame.jpg");
      const a = mainAgain(j);
      const ok = await onRepeat("i2v", { ...a, text: `${j.prompt.replace(/\s*\(\+\)$/, "")} (+)`.slice(0, 2000), duration: 5, image, extendOf: { id: j.id, url: j.video_url } });
      setNotice(ok ? t("lib.extendQueued") : "");
    } catch (e) { setNotice((e as Error).message === "lib.frameFail" ? t("lib.frameFail") : err(e)); } finally { setBusy(""); }
  }

  function openInEditor(j: JobRow) {
    const k = jobKind(j), url = j.video_url!;
    const kind = mediaOf(k, url);
    const name = j.prompt.slice(0, 30);
    const p = params(j);
    const prev = p.extend_url && typeof p.extend_url === "string" ? [{ kind: "video" as const, src: p.extend_url, name: `${name} (1)` }] : [];
    toEditor([...prev, { kind: kind === "audio" ? (k === "music" ? "music" : "voice") : kind, src: url, name }]);
  }

  if (!loggedIn) {
    return (
      <div className="card center-card">
        <h1>{t("nav.Proyectos")}</h1>
        <p className="muted">{t("lib.loginSub")}</p>
        <button className="btn" onClick={onLogin}>{t("common.login")}</button>
      </div>
    );
  }

  const FILTERS: [LibFilter | "edits", Key][] = [["all", "lib.f.all"], ["video", "lib.f.video"], ["image", "lib.f.image"], ["audio", "lib.f.audio"], ["fav", "lib.f.fav"], ["edits", "projects.edits"]];
  const kindLabel = (k: string) => t((`lib.k.${k}` as Key));

  const card = (j: JobRow) => {
    const k = jobKind(j), url = j.video_url!, m = mediaOf(k, url);
    const ext = !!params(j).extend_of;
    return (
      <article key={j.id} className={`lib-card a${(j.aspect || "1:1").replace(":", "x")}`}>
        <button className="lib-media" onClick={() => setOpen(j)} aria-label={`${t("lib.open")}: ${j.prompt.slice(0, 60)}`}>
          {m === "video" ? (
            <video src={`${url}#t=0.3`} muted playsInline preload="metadata" loop
              onMouseEnter={(e) => void e.currentTarget.play().catch(() => {})} onMouseLeave={(e) => e.currentTarget.pause()} />
          ) : m === "image" ? <img src={url} alt="" loading="lazy" /> : <span className="lib-audio"><AudioLines size={34} strokeWidth={1.5} aria-hidden /></span>}
          <span className="lib-kind">{m === "video" ? <Film size={11} aria-hidden /> : m === "image" ? <ImageIcon size={11} aria-hidden /> : <AudioLines size={11} aria-hidden />} {kindLabel(k)}{ext ? ` · ${t("lib.continued")}` : ""}</span>
        </button>
        <button className={`lib-fav${j.favorite ? " on" : ""}`} onClick={() => void toggleFav(j)} aria-pressed={!!j.favorite} aria-label={t("lib.fav")}><Heart size={16} aria-hidden /></button>
        <div className="lib-meta">
          <p title={j.prompt}>{j.prompt}</p>
          <small>{new Date(j.created_at).toLocaleDateString(lang, { day: "numeric", month: "short" })}</small>
        </div>
      </article>
    );
  };

  return (
    <div className="library">
      <div className="row-between">
        <div>
          <h1>{t("nav.Proyectos")}</h1>
          <p className="muted">{t("lib.sub")}</p>
        </div>
      </div>
      <div className="chips lib-filters" role="tablist">
        {FILTERS.map(([f, k]) => <button key={f} role="tab" aria-selected={filter === f} className={filter === f ? "on" : ""} onClick={() => setFilter(f)}>{t(k)}</button>)}
      </div>
      {notice ? <p className="notice" role="status">{notice}</p> : null}

      {filter === "edits" ? (
        projects === null ? <p className="muted">{t("img.working")}</p> : projects.length === 0 ? <p className="muted">{t("ed.noProjects")}</p> : (
          <div className="grid4">
            {projects.map((p) => (
              <button key={p.id} className="card project project-btn" onClick={() => onOpenProject(p.id)}>
                {p.cover ? <img src={p.cover} alt="" /> : <div className="thumb" />}
                <div><strong>{p.name}</strong><small>{new Date(p.updated_at).toLocaleDateString(lang)}</small></div>
              </button>
            ))}
          </div>
        )
      ) : items === null ? (
        <div className="lib-grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="lib-card skeleton" aria-hidden />)}</div>
      ) : items.length === 0 ? (
        <div className="card lib-empty"><p>{filter === "fav" ? t("lib.emptyFav") : t("lib.empty")}</p></div>
      ) : (
        <>
          <div className="lib-grid">{items.map(card)}</div>
          {more ? <button className="btn-quiet lib-more" onClick={() => void load(filter, true)}>{t("lib.more")}</button> : null}
        </>
      )}

      {open ? (
        <div className="lib-view" role="dialog" aria-modal="true" aria-label={open.prompt.slice(0, 60)} onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}>
          <div className="lib-view-box">
            <button className="ghost lib-close" onClick={() => setOpen(null)} aria-label={t("lib.close")}><X size={20} aria-hidden /></button>
            {(() => {
              const k = jobKind(open), url = open.video_url!, m = mediaOf(k, url);
              const extra = (open.result_urls || []).filter((u) => u !== url);
              return (
                <>
                  <div className="lib-view-media">
                    {m === "video" ? <video src={url} controls autoPlay playsInline loop /> : m === "image" ? <img src={url} alt={open.prompt} /> : <audio src={url} controls autoPlay />}
                  </div>
                  {extra.length ? <div className="lib-extra">{extra.map((u) => <button key={u} onClick={() => setOpen({ ...open, video_url: u, result_urls: [url, ...extra.filter((x) => x !== u)] })}><img src={u} alt="" /></button>)}</div> : null}
                  <div className="lib-view-info">
                    <span className="lib-kind static">{kindLabel(k)}</span>
                    <p>{open.prompt}</p>
                    <small className="muted">{new Date(open.created_at).toLocaleString(lang)}</small>
                    <div className="lib-actions">
                      {canRepeat(open) ? <button className="btn" onClick={() => void repeat(open)}><RefreshCw size={15} aria-hidden /> {t("lib.repeat")}</button> : null}
                      {MAIN.includes(k) || k === "image" ? <button className="btn-quiet" onClick={() => onEditIdea(open, k)}><Pencil size={15} aria-hidden /> {t("lib.editIdea")}</button> : null}
                      {m === "video" && MAIN.includes(k) ? (
                        <button className="btn-quiet" disabled={busy === open.id} onClick={() => void extend(open)}><StretchHorizontal size={15} aria-hidden /> {busy === open.id ? t("img.working") : t("lib.extend")}</button>
                      ) : null}
                      <button className="btn-quiet" onClick={() => openInEditor(open)}><Clapperboard size={15} aria-hidden /> {params(open).extend_of ? t("lib.joinEditor") : t("ed.openInEditor")}</button>
                      <button className="btn-quiet" onClick={() => void save(url, `somber-${k}-${open.id.slice(0, 6)}.${m === "video" ? "mp4" : m === "audio" ? "mp3" : "png"}`)}><Download size={15} aria-hidden /> {t("lib.download")}</button>
                      <button className={`btn-quiet${open.favorite ? " on" : ""}`} onClick={() => void toggleFav(open)} aria-pressed={!!open.favorite}><Heart size={15} aria-hidden /> {open.favorite ? t("lib.unfav") : t("lib.fav")}</button>
                      <button className="ghost sm" onClick={() => void hide(open)}><EyeOff size={14} aria-hidden /> {t("lib.hide")}</button>
                    </div>
                    {canRepeat(open) ? <p className="muted small">{t("lib.repeatCost", { n: PAID.includes(k) ? Number(params(open).amount) || 1 : 1 })}</p> : null}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      ) : null}
    </div>
  );
}
