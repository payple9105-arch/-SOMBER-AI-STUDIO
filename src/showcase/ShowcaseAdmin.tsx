// Panel solo para la cuenta de creador: crea los vídeos de muestra con la IA de la app
// y los pone en la portada. Si cierras la app a medias, al volver publica lo que ya terminó.
import { useCallback, useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Sparkles, Trash2 } from "lucide-react";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/es";
import { paidGenerate } from "../lib/generate";
import { MAX_RUNNING, runningCount } from "../lib/queue";
import {
  CURATED, CAPTION, curatedJobs, listShowcase, publishShowcase, removeShowcase, setShowcasePublished,
  type CuratedJob, type ShowcaseItem,
} from "../lib/showcase";

const PRICE = 0.27; // fal.ai, PixVerse 720p, 5 s
const STALE = 20 * 60 * 1000;

export default function ShowcaseAdmin() {
  const { t, lang } = useI18n();
  const usd = (n: number) => (n * PRICE).toLocaleString(lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const [items, setItems] = useState<ShowcaseItem[]>([]);
  const [jobs, setJobs] = useState<CuratedJob[]>([]);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState("");
  const publishing = useRef(new Set<string>());

  const refresh = useCallback(async () => {
    try {
      const [it, jb] = await Promise.all([listShowcase(true), curatedJobs()]);
      setItems(it); setJobs(jb);
    } catch { /* se reintenta en la próxima vuelta */ }
  }, []);

  // Publica lo que ya terminó y aún no está en la portada.
  useEffect(() => {
    for (const c of CURATED) {
      if (items.some((x) => x.slot === c.slot) || publishing.current.has(c.slot) || busy.has(c.slot)) continue;
      const done = jobs.find((j) => j.slot === c.slot && j.status === "completed" && j.video_url);
      if (!done) continue;
      publishing.current.add(c.slot);
      void publishShowcase({ url: done.video_url!, prompt: t(c.caption), slot: c.slot, jobId: done.id, position: CURATED.indexOf(c) })
        .then(refresh).catch((e) => setMsg(e instanceof Error ? e.message : String(e)))
        .finally(() => publishing.current.delete(c.slot));
    }
  }, [items, jobs, busy, refresh, t]);

  useEffect(() => { void refresh(); const iv = window.setInterval(() => void refresh(), 15000); return () => window.clearInterval(iv); }, [refresh]);

  const state = (slot: string): "published" | "ready" | "running" | "failed" | "todo" => {
    if (items.some((x) => x.slot === slot)) return "published";
    if (busy.has(slot)) return "running";
    const mine = jobs.filter((j) => j.slot === slot);
    if (mine.some((j) => j.status === "completed" && j.video_url)) return "ready";
    if (mine.some((j) => ["queued", "processing"].includes(j.status) && Date.now() - Date.parse(j.created_at) < STALE)) return "running";
    if (mine.length) return "failed";
    return "todo";
  };
  const pending = CURATED.filter((c) => ["todo", "failed"].includes(state(c.slot)));

  async function createAll() {
    if (!pending.length) return;
    if (!window.confirm(t("adm.confirm", { n: pending.length, usd: usd(pending.length) }))) return;
    setMsg("");
    const queue = [...pending];
    const worker = async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        while (runningCount() >= MAX_RUNNING) await new Promise((r) => setTimeout(r, 3000));
        const cur = c;
        setBusy((s) => new Set(s).add(cur.slot));
        const body = { text: cur.prompt, style: cur.style, aspect: "16:9", duration_sec: 5, anime: !!cur.anime };
        try {
          // Al terminar, el efecto de arriba lo copia y lo publica.
          await paidGenerate("video", body, t(cur.caption), undefined, 1, { params: { body, amount: 1, showcase: cur.slot } });
        } catch (e) {
          const m = e instanceof Error ? e.message : String(e);
          setMsg(`${t(cur.caption)}: ${m.startsWith("err.") ? t(m as Key) : m}`);
        } finally {
          setBusy((s) => { const n = new Set(s); n.delete(cur.slot); return n; });
          void refresh();
        }
      }
    };
    await Promise.all(Array.from({ length: MAX_RUNNING }, worker));
  }

  const toggle = async (x: ShowcaseItem) => { await setShowcasePublished(x.id, !x.published); void refresh(); };
  const remove = async (x: ShowcaseItem) => { if (window.confirm(t("adm.removeQ"))) { await removeShowcase(x.id); void refresh(); } };
  const label = { published: t("adm.published"), ready: t("adm.ready"), running: t("adm.running"), failed: t("adm.failed"), todo: t("adm.todo") };

  return (
    <section className="adm card" aria-labelledby="adm-title">
      <div className="adm-head">
        <div>
          <h2 id="adm-title">{t("adm.title")}</h2>
          <p className="muted small">{t("adm.sub")}</p>
        </div>
        <button className="btn" disabled={!pending.length || busy.size > 0} onClick={() => void createAll()}>
          <Sparkles size={16} aria-hidden />
          {busy.size ? t("adm.creating", { n: busy.size }) : pending.length ? t("adm.createN", { n: pending.length, usd: usd(pending.length) }) : t("adm.allDone")}
        </button>
      </div>
      {msg ? <p className="notice">{msg}</p> : null}
      <ul className="adm-list">
        {CURATED.map((c) => {
          const st = state(c.slot);
          const it = items.find((x) => x.slot === c.slot);
          return (
            <li key={c.slot} className={`adm-${st}${it && !it.published ? " off" : ""}`}>
              <span className="adm-thumb">
                {it ? <video src={it.video_url} poster={it.poster_url || undefined} muted playsInline preload="metadata" /> : st === "running" ? <span className="q-spin" aria-hidden /> : null}
              </span>
              <span className="adm-text"><strong>{t(c.caption)}</strong><small>{it && !it.published ? t("adm.hidden") : label[st]}</small></span>
              {it ? (
                <span className="adm-acts">
                  <button className="ghost sm" onClick={() => void toggle(it)} aria-label={it.published ? t("adm.hide") : t("adm.show")}>{it.published ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />}</button>
                  <button className="ghost sm" onClick={() => void remove(it)} aria-label={t("adm.remove")}><Trash2 size={15} aria-hidden /></button>
                </span>
              ) : null}
            </li>
          );
        })}
        {items.filter((x) => !x.slot || !CAPTION[x.slot]).map((x) => (
          <li key={x.id} className={x.published ? "adm-published" : "adm-published off"}>
            <span className="adm-thumb"><video src={x.video_url} poster={x.poster_url || undefined} muted playsInline preload="metadata" /></span>
            <span className="adm-text"><strong>{x.prompt}</strong><small>{x.published ? t("adm.published") : t("adm.hidden")}</small></span>
            <span className="adm-acts">
              <button className="ghost sm" onClick={() => void toggle(x)} aria-label={x.published ? t("adm.hide") : t("adm.show")}>{x.published ? <Eye size={15} aria-hidden /> : <EyeOff size={15} aria-hidden />}</button>
              <button className="ghost sm" onClick={() => void remove(x)} aria-label={t("adm.remove")}><Trash2 size={15} aria-hidden /></button>
            </span>
          </li>
        ))}
      </ul>
      <p className="muted small">{t("adm.help")}</p>
    </section>
  );
}
