// Bandeja flotante con lo que se está creando: se ve desde cualquier pantalla
// y avisa cuando algo termina.
import { useEffect, useRef, useState } from "react";
import { AudioLines, Bell, Check, ChevronDown, Film, Image as ImageIcon, Layers, TriangleAlert, X } from "lucide-react";
import { clearFinished, removeTask, useQueue, type QTask } from "../lib/queue";
import { useI18n } from "../i18n";
import type { Key } from "../i18n/es";
import { askNotify, isIOS, isStandalone, notifyDone, notifyPermission } from "../pwa/device";

const isImg = (u: string) => /\.(png|jpe?g|webp|gif)(\?|$)/i.test(u);
const AUDIO = ["voice", "music"];

function Elapsed({ from }: { from: number }) {
  const [, tick] = useState(0);
  useEffect(() => { const iv = window.setInterval(() => tick((n) => n + 1), 1000); return () => window.clearInterval(iv); }, []);
  const s = Math.max(0, Math.floor((Date.now() - from) / 1000));
  return <>{Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</>;
}

export default function QueueTray({ onOpenLibrary }: { onOpenLibrary: () => void }) {
  const { t } = useI18n();
  const tasks = useQueue();
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<QTask | null>(null);
  const seen = useRef(new Map(tasks.map((x) => [x.id, x.status])));
  const [perm, setPerm] = useState(notifyPermission);

  // Aviso cuando algo pasa de «creando» a «listo».
  useEffect(() => {
    for (const x of tasks) {
      const before = seen.current.get(x.id);
      if (before === "running" && x.status === "done") {
        setToast(x);
        if (document.hidden) void notifyDone(t("lib.ready", { what: t(`lib.k.${x.kind}` as Key) }), x.label);
        window.setTimeout(() => setToast((c) => (c?.id === x.id ? null : c)), 5000);
      }
      seen.current.set(x.id, x.status);
    }
  }, [tasks]);

  const running = tasks.filter((x) => x.status === "running").length;
  if (!tasks.length && !toast) return null;
  const kindLabel = (k: string) => t(`lib.k.${k}` as Key);
  const icon = (x: QTask) => (AUDIO.includes(x.kind) ? AudioLines : x.url && isImg(x.url) ? ImageIcon : x.kind === "image" || x.kind === "anime_image" ? ImageIcon : Film);

  return (
    <div className="qtray">
      {toast && !open ? (
        <button className="qtoast" onClick={() => { setToast(null); onOpenLibrary(); }}>
          {toast.url && isImg(toast.url) ? <img src={toast.url} alt="" /> : <span className="qtoast-ico"><Check size={18} aria-hidden /></span>}
          <span><strong>{t("lib.ready", { what: kindLabel(toast.kind) })}</strong><small>{t("lib.seeLibrary")}</small></span>
        </button>
      ) : null}
      {open ? (
        <div className="qpanel card" role="dialog" aria-label={t("lib.queueTitle")}>
          <div className="row-between">
            <strong>{t("lib.queueTitle")}</strong>
            <button className="ghost" onClick={() => setOpen(false)} aria-label={t("lib.close")}><ChevronDown size={18} aria-hidden /></button>
          </div>
          <ul>
            {tasks.map((x) => {
              const I = icon(x);
              return (
                <li key={x.id} className={`q-${x.status}`}>
                  <span className="q-ico">
                    {x.status === "running" ? <span className="q-spin" aria-hidden /> : null}
                    {x.status === "done" && x.url && isImg(x.url) ? <img src={x.url} alt="" /> : x.status === "failed" ? <TriangleAlert size={16} aria-hidden /> : <I size={16} aria-hidden />}
                  </span>
                  <span className="q-text">
                    <strong>{x.label}</strong>
                    <small>{kindLabel(x.kind)} · {x.status === "running" ? <Elapsed from={x.startedAt} /> : x.status === "done" ? t("lib.done") : t("lib.failed")}</small>
                  </span>
                  {x.status === "done" ? <button className="ghost sm" onClick={() => { setOpen(false); onOpenLibrary(); }}>{t("lib.see")}</button> : null}
                  {x.status !== "running" ? <button className="ghost sm" onClick={() => removeTask(x.id)} aria-label={t("lib.close")}><X size={14} aria-hidden /></button> : null}
                </li>
              );
            })}
          </ul>
          <p className="muted small">{t("lib.queueHelp")}</p>
          {running && perm === "default" ? (
            <button className="ghost sm q-bell" onClick={() => void askNotify().then(() => setPerm(notifyPermission()))}>
              <Bell size={14} aria-hidden /> {t("pwa.notifyMe")}
            </button>
          ) : running && perm === "unsupported" && isIOS() && !isStandalone() ? <p className="muted small">{t("pwa.notifyIos")}</p> : null}
          {tasks.some((x) => x.status !== "running") ? <button className="ghost sm" onClick={clearFinished}>{t("lib.clearDone")}</button> : null}
        </div>
      ) : tasks.length ? (
        <button className={`qpill${running ? " busy" : ""}`} onClick={() => setOpen(true)} aria-label={t("lib.queueTitle")}>
          {running ? <span className="q-spin" aria-hidden /> : <Layers size={16} aria-hidden />}
          {running ? t("lib.creatingN", { n: running }) : t("lib.readyN", { n: tasks.filter((x) => x.status === "done").length })}
        </button>
      ) : null}
    </div>
  );
}
