// Tarjeta «Instala Somber»: en iPhone explica los dos toques de Safari;
// en Android y Chrome de ordenador abre el aviso de instalación del navegador.
import { useEffect, useState } from "react";
import { Share, SquarePlus, X } from "lucide-react";
import { useI18n } from "../i18n";
import { canPromptInstall, isIOS, isStandalone, onInstallChange, promptInstall } from "./device";
import { LogoMark } from "../Brand";

const KEY = "somber-install-dismissed";
const dismissedRecently = () => {
  try { return Date.now() - Number(localStorage.getItem(KEY) || 0) < 1000 * 60 * 60 * 24 * 21; } catch { return false; }
};

export default function InstallCard() {
  const { t } = useI18n();
  const [hidden, setHidden] = useState(() => isStandalone() || dismissedRecently());
  const [, bump] = useState(0);
  useEffect(() => onInstallChange(() => bump((n) => n + 1)), []);
  const ios = isIOS();
  if (hidden || (!ios && !canPromptInstall())) return null;
  const close = () => { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* sin almacenamiento */ } setHidden(true); };
  return (
    <aside className="install card" aria-label={t("pwa.title")}>
      <LogoMark size={44} />
      <div className="install-copy">
        <strong>{t("pwa.title")}</strong>
        {ios ? (
          <ol className="install-steps">
            <li>{t("pwa.ios1")} <Share size={15} aria-label={t("pwa.share")} /></li>
            <li>{t("pwa.ios2")} <SquarePlus size={15} aria-hidden /></li>
          </ol>
        ) : <small>{t("pwa.text")}</small>}
      </div>
      {ios ? null : <button className="btn tiny" onClick={() => void promptInstall().then((ok) => { if (ok) setHidden(true); })}>{t("pwa.install")}</button>}
      <button className="ghost install-x" onClick={close} aria-label={t("pwa.later")}><X size={16} aria-hidden /></button>
    </aside>
  );
}
