// Comunidad, al estilo de las plantillas de CapCut: explora plantillas de otros
// creadores, úsalas con tus propios datos, y publica las tuyas (también bocetos).
import { useEffect, useMemo, useState } from "react";
import { Heart, Play, Search, Upload, X, EyeOff, Eye, Trash2 } from "lucide-react";
import {
  deleteTemplate, fillPrompt, listTemplates, moderateTemplate, myLikedIds, myRecentImages, placeholders,
  publishTemplate, recordTemplateUse, setTemplateStatus, shrinkImage, toggleLike, uploadCommunityImage,
  type Template, type TemplateKind,
} from "../lib/community";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/es";
import { communityError } from "./errors";

type Tab = "explore" | "publish" | "mine";
type Props = {
  loggedIn: boolean;
  isCreator: boolean;
  onLogin: () => void;
  onUse: (tpl: Template, prompt: string) => void;
};

const KINDS: TemplateKind[] = ["image", "video", "anime", "sketch"];
const STYLES = ["", "Cinemático", "Anime", "Acuarela", "Cyberpunk", "Noir", "Digital"] as const;

export default function Community({ loggedIn, isCreator, onLogin, onUse }: Props) {
  const { t } = useI18n();
  const err = (e: unknown) => communityError(t, e);
  const [tab, setTab] = useState<Tab>("explore");
  const [sort, setSort] = useState<"popular" | "new">("popular");
  const [kind, setKind] = useState<TemplateKind | "">("");
  const [search, setSearch] = useState("");
  const [items, setItems] = useState<Template[]>([]);
  const [mine, setMine] = useState<Template[]>([]);
  const [liked, setLiked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [open, setOpen] = useState<Template | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});

  async function loadExplore() {
    setLoading(true);
    try {
      setItems(await listTemplates({ sort, kind, search }));
      if (loggedIn) setLiked(await myLikedIds());
    } catch (e) { setNotice(err(e)); } finally { setLoading(false); }
  }
  async function loadMine() {
    if (!loggedIn) return;
    try { setMine(await listTemplates({ sort: "new", mine: true })); } catch (e) { setNotice(err(e)); }
  }

  useEffect(() => { if (tab === "explore") void loadExplore(); }, [tab, sort, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (tab === "mine") void loadMine(); }, [tab, loggedIn]); // eslint-disable-line react-hooks/exhaustive-deps

  function openTpl(tpl: Template) {
    setOpen(tpl);
    setValues({});
  }

  async function like(tpl: Template) {
    if (!loggedIn) { onLogin(); return; }
    try {
      const n = await toggleLike(tpl.id);
      setLiked((s) => { const c = new Set(s); if (c.has(tpl.id)) c.delete(tpl.id); else c.add(tpl.id); return c; });
      const upd = (x: Template) => (x.id === tpl.id ? { ...x, likes_count: n } : x);
      setItems((l) => l.map(upd));
      setOpen((o) => (o ? upd(o) : o));
    } catch (e) { setNotice(err(e)); }
  }

  async function use(tpl: Template) {
    if (!loggedIn) { onLogin(); return; }
    try {
      await recordTemplateUse(tpl.id);
      onUse(tpl, fillPrompt(tpl.prompt, values));
    } catch (e) { setNotice(err(e)); }
  }

  return (
    <div className="community">
      <div className="row-between community-head">
        <div>
          <h1>{t("com.title")}</h1>
          <p className="muted">{t("com.sub")}</p>
        </div>
      </div>
      <div className="stories-tabs" role="tablist">
        {([["explore", "com.explore"], ["publish", "com.publish"], ["mine", "com.mine"]] as [Tab, Key][]).map(([id, k]) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? "on" : ""} onClick={() => { setNotice(""); setTab(id); }}>{t(k)}</button>
        ))}
      </div>
      {notice ? <p className="notice">{notice}</p> : null}

      {tab === "explore" ? (
        <>
          <form className="community-filters" onSubmit={(e) => { e.preventDefault(); void loadExplore(); }}>
            <label className="search community-search">
              <Search size={16} aria-hidden />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("com.search")} aria-label={t("com.search")} />
            </label>
            <div className="chips">
              <button type="button" className={kind === "" ? "on" : ""} onClick={() => setKind("")}>{t("com.all")}</button>
              {KINDS.map((k) => <button key={k} type="button" className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{t(`com.kind.${k}` as Key)}</button>)}
            </div>
            <div className="chips">
              <button type="button" className={sort === "popular" ? "on" : ""} onClick={() => setSort("popular")}>{t("com.popular")}</button>
              <button type="button" className={sort === "new" ? "on" : ""} onClick={() => setSort("new")}>{t("com.new")}</button>
            </div>
          </form>
          {loading ? <p className="muted">{t("com.loading")}</p> : items.length === 0 ? (
            <div className="card creator-empty"><p>{t("com.empty")}</p><button className="btn" onClick={() => setTab("publish")}>{t("com.beFirst")}</button></div>
          ) : (
            <div className="tpl-grid">
              {items.map((tpl) => (
                <button key={tpl.id} className="tpl-card" onClick={() => openTpl(tpl)}>
                  <div className={`tpl-media a${tpl.aspect.replace(":", "x")}`}>
                    <img src={tpl.preview_url} alt="" loading="lazy" />
                    <span className="tpl-kind">{t(`com.kind.${tpl.kind}` as Key)}</span>
                  </div>
                  <strong>{tpl.title}</strong>
                  <small className="muted">@{tpl.author_name} · <Heart size={12} aria-hidden /> {tpl.likes_count} · <Play size={12} aria-hidden /> {tpl.uses_count}</small>
                </button>
              ))}
            </div>
          )}
        </>
      ) : null}

      {tab === "publish" ? (
        loggedIn ? <PublishForm onDone={(tpl) => { setNotice(t("com.published", { title: tpl.title })); setTab("mine"); }} /> : (
          <div className="card stories-login"><p className="muted">{t("com.loginToPublish")}</p><button className="btn" onClick={onLogin}>{t("common.login")}</button></div>
        )
      ) : null}

      {tab === "mine" ? (
        !loggedIn ? (
          <div className="card stories-login"><p className="muted">{t("com.loginToPublish")}</p><button className="btn" onClick={onLogin}>{t("common.login")}</button></div>
        ) : mine.length === 0 ? (
          <div className="card creator-empty"><p>{t("com.noMine")}</p><button className="btn" onClick={() => setTab("publish")}>{t("com.publish")}</button></div>
        ) : (
          <div className="mine-list">
            {mine.map((tpl) => (
              <div key={tpl.id} className="card mine-item">
                <img src={tpl.preview_url} alt="" />
                <div>
                  <strong>{tpl.title}</strong>
                  <small className="muted">{t(`com.kind.${tpl.kind}` as Key)} · <Heart size={12} aria-hidden /> {tpl.likes_count} · {t("com.usedBy", { n: tpl.uses_count })}</small>
                  <small className={tpl.status === "published" ? "ok-text" : "muted"}>{tpl.status === "published" ? t("com.statusPublished") : t("com.statusHidden")}</small>
                  <small className="muted">{t("com.earnHint")}</small>
                </div>
                <div className="mine-actions">
                  <button className="ghost sm" onClick={async () => {
                    try { const st = tpl.status === "published" ? "hidden" : "published"; await setTemplateStatus(tpl.id, st); setMine((l) => l.map((x) => (x.id === tpl.id ? { ...x, status: st } : x))); } catch (e) { setNotice(err(e)); }
                  }}>{tpl.status === "published" ? <><EyeOff size={14} aria-hidden /> {t("com.hide")}</> : <><Eye size={14} aria-hidden /> {t("com.show")}</>}</button>
                  <button className="ghost sm" onClick={async () => {
                    if (!confirm(t("com.confirmDelete", { title: tpl.title }))) return;
                    try { await deleteTemplate(tpl.id); setMine((l) => l.filter((x) => x.id !== tpl.id)); } catch (e) { setNotice(err(e)); }
                  }}><Trash2 size={14} aria-hidden /> {t("common.delete")}</button>
                </div>
              </div>
            ))}
          </div>
        )
      ) : null}

      {open ? (
        <div className="lightbox" role="dialog" aria-modal="true" aria-label={open.title} onClick={(e) => { if (e.target === e.currentTarget) setOpen(null); }}>
          <div className="lightbox-card">
            <button className="ghost lightbox-close" onClick={() => setOpen(null)} aria-label={t("img.close")}><X size={20} aria-hidden /></button>
            <div className="lightbox-img"><img src={open.preview_url} alt={open.title} /></div>
            <div className="lightbox-side">
              <div>
                <span className="tpl-kind static">{t(`com.kind.${open.kind}` as Key)}</span>
                <h2 className="tpl-title">{open.title}</h2>
                <small className="muted">@{open.author_name} · {t("com.usedBy", { n: open.uses_count })}</small>
              </div>
              {open.description ? <p>{open.description}</p> : null}
              {open.reference_url ? (
                <div className="tpl-sketch"><img src={open.reference_url} alt="" /><small className="muted">{t("com.sketchNote")}</small></div>
              ) : null}
              {placeholders(open.prompt).length ? (
                <div className="tpl-fields">
                  <p className="label">{t("com.fillIn")}</p>
                  {placeholders(open.prompt).map((p) => (
                    <label key={p} className="field">{p}<input value={values[p] || ""} maxLength={120} placeholder={p} onChange={(e) => setValues((v) => ({ ...v, [p]: e.target.value }))} /></label>
                  ))}
                </div>
              ) : null}
              <p className="tpl-prompt">“{fillPrompt(open.prompt, values)}”</p>
              <div className="lightbox-actions">
                <button className="btn" onClick={() => void use(open)}><Play size={16} aria-hidden /> {t("com.use")}</button>
                <button className={`btn-quiet${liked.has(open.id) ? " liked" : ""}`} onClick={() => void like(open)}><Heart size={16} aria-hidden /> {open.likes_count}</button>
                {isCreator ? (
                  <button className="ghost sm" onClick={async () => { try { await moderateTemplate(open.id, "hidden"); setItems((l) => l.filter((x) => x.id !== open.id)); setOpen(null); } catch (e) { setNotice(err(e)); } }}><EyeOff size={14} aria-hidden /> {t("com.moderate")}</button>
                ) : null}
              </div>
              <p className="muted small">{t("com.useCost")}</p>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PublishForm({ onDone }: { onDone: (tpl: Template) => void }) {
  const { t } = useI18n();
  const recent = useMemo(() => myRecentImages(), []);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [kind, setKind] = useState<TemplateKind>("image");
  const [prompt, setPrompt] = useState("");
  const [style, setStyle] = useState<(typeof STYLES)[number]>("");
  const [aspect, setAspect] = useState<Template["aspect"]>("1:1");
  const [preview, setPreview] = useState("");
  const [sketch, setSketch] = useState("");
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  async function upload(file: File, target: "preview" | "sketch") {
    setBusy(target); setNotice("");
    try {
      const url = await uploadCommunityImage(await shrinkImage(file));
      if (target === "preview") setPreview(url); else setSketch(url);
    } catch (e) { setNotice(communityError(t, e)); } finally { setBusy(""); }
  }

  async function submit() {
    if (title.trim().length < 3) { setNotice(t("com.needTitle")); return; }
    if (prompt.trim().length < 3) { setNotice(t("com.needPrompt")); return; }
    if (!preview) { setNotice(t("com.needPreview")); return; }
    if (kind === "sketch" && !sketch) { setNotice(t("com.needSketch")); return; }
    setBusy("publish"); setNotice("");
    try {
      const tpl = await publishTemplate({
        title: title.trim(), description: description.trim(), kind, prompt: prompt.trim(),
        style: style || null, aspect, preview_url: preview, reference_url: kind === "sketch" ? sketch : null,
        tags: tags.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean).slice(0, 5),
      });
      onDone(tpl);
    } catch (e) { setNotice(communityError(t, e)); } finally { setBusy(""); }
  }

  return (
    <div className="stories-grid">
      <div className="card">
        <h2>{t("com.publishTitle")}</h2>
        <label className="field">{t("com.fTitle")}<input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} placeholder={t("com.fTitlePh")} /></label>
        <label className="field">{t("com.fDesc")}<textarea value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder={t("com.fDescPh")} /></label>
        <p className="label">{t("com.fKind")}</p>
        <div className="chips">{KINDS.map((k) => <button key={k} type="button" className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{t(`com.kind.${k}` as Key)}</button>)}</div>
        <p className="muted small">{t(`com.kindHelp.${kind}` as Key)}</p>
        <label className="field">{t("com.fPrompt")}<textarea value={prompt} maxLength={2000} onChange={(e) => setPrompt(e.target.value)} placeholder={t("com.fPromptPh")} /></label>
        <p className="muted small">{t("com.fPromptHelp")}</p>
        <p className="label">{t("common.style")}</p>
        <div className="chips">{STYLES.map((s) => <button key={s || "none"} type="button" className={style === s ? "on" : ""} onClick={() => setStyle(s)}>{s ? t(`style.${s}` as Key) : t("img.noStyle")}</button>)}</div>
        <p className="label">{t("common.format")}</p>
        <div className="chips">{(["1:1", "9:16", "16:9"] as const).map((a) => <button key={a} type="button" className={aspect === a ? "on" : ""} onClick={() => setAspect(a)}>{a}</button>)}</div>
        <label className="field">{t("com.fTags")}<input value={tags} maxLength={120} onChange={(e) => setTags(e.target.value)} placeholder={t("com.fTagsPh")} /></label>
      </div>
      <div className="card">
        <h2>{t("com.fPreview")}</h2>
        <p className="muted small">{t("com.fPreviewHelp")}</p>
        {preview ? <img className="tpl-preview-pick" src={preview} alt="" /> : null}
        <label className="btn-quiet sm upload-btn"><Upload size={14} aria-hidden /> {busy === "preview" ? t("story.uploading") : t("com.uploadImage")}
          <input hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f, "preview"); }} />
        </label>
        {recent.length ? (
          <>
            <p className="label">{t("com.fromCreations")}</p>
            <div className="pick-grid">
              {recent.map((r) => (
                <button key={r.url} type="button" className={preview === r.url ? "on" : ""} onClick={() => { setPreview(r.url); if (!prompt) setPrompt(r.prompt.split(" → ")[0]); }}><img src={r.url} alt="" /></button>
              ))}
            </div>
          </>
        ) : null}
        {kind === "sketch" ? (
          <>
            <h2>{t("com.fSketch")}</h2>
            <p className="muted small">{t("com.fSketchHelp")}</p>
            {sketch ? <img className="tpl-preview-pick" src={sketch} alt="" /> : null}
            <label className="btn-quiet sm upload-btn"><Upload size={14} aria-hidden /> {busy === "sketch" ? t("story.uploading") : t("com.uploadSketch")}
              <input hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f, "sketch"); }} />
            </label>
          </>
        ) : null}
        <button className="btn wide lg" disabled={!!busy} onClick={() => void submit()}>{busy === "publish" ? t("img.working") : t("com.publishBtn")}</button>
        {notice ? <p className="notice">{notice}</p> : null}
        <p className="muted small">{t("com.rules")}</p>
      </div>
    </div>
  );
}
