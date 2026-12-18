// Idiomas de la app. Se detecta el del navegador la primera vez y se recuerda el elegido.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import es, { type Key } from "./es";
import en from "./en";
import pt from "./pt";
import fr from "./fr";
import de from "./de";
import it from "./it";

export const LANGS = { es, en, pt, fr, de, it } as const;
export type Lang = keyof typeof LANGS;
export const LANG_CODES = Object.keys(LANGS) as Lang[];
const STORAGE_KEY = "somber-lang";

/** Voces de narración por idioma (deben coincidir con TTS_VOICES del servidor). */
export const STORY_VOICES: Record<Lang, [string, "voice.female" | "voice.male" | "voice.deep", string][]> = {
  es: [["ef_dora", "voice.female", "Dora"], ["em_alex", "voice.male", "Álex"], ["em_santa", "voice.deep", "Santa"]],
  en: [["af_heart", "voice.female", "Heart"], ["am_michael", "voice.male", "Michael"], ["am_onyx", "voice.deep", "Onyx"]],
  pt: [["pf_dora", "voice.female", "Dora"], ["pm_alex", "voice.male", "Alex"], ["pm_santa", "voice.deep", "Santa"]],
  fr: [["ff_siwis", "voice.female", "Siwis"]],
  de: [["Sarah", "voice.female", "Sarah"], ["Daniel", "voice.male", "Daniel"], ["George", "voice.deep", "George"]],
  it: [["if_sara", "voice.female", "Sara"], ["im_nicola", "voice.male", "Nicola"]],
};

export function voiceLang(voice: string): Lang {
  return (LANG_CODES.find((l) => STORY_VOICES[l].some(([v]) => v === voice)) || "es");
}

export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved in LANGS) return saved as Lang;
  } catch { /* sin almacenamiento */ }
  for (const l of navigator.languages || [navigator.language]) {
    const code = l.slice(0, 2).toLowerCase();
    if (code in LANGS) return code as Lang;
  }
  return "es";
}

export type T = (key: Key, vars?: Record<string, string | number>) => string;

export function translate(lang: Lang, key: Key, vars?: Record<string, string | number>): string {
  let s: string = LANGS[lang][key] ?? es[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

type Ctx = { lang: Lang; setLang: (l: Lang) => void; t: T };
const I18n = createContext<Ctx>({ lang: "es", setLang: () => {}, t: (k, v) => translate("es", k, v) });

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(detectLang);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = translate(lang, "seo.title");
    document.querySelector('meta[name="description"]')?.setAttribute("content", translate(lang, "seo.desc"));
  }, [lang]);
  const value = useMemo<Ctx>(() => ({
    lang,
    setLang: (l) => {
      setLangState(l);
      try { localStorage.setItem(STORAGE_KEY, l); } catch { /* sin almacenamiento */ }
    },
    t: (k, v) => translate(lang, k, v),
  }), [lang]);
  return <I18n.Provider value={value}>{children}</I18n.Provider>;
}

export const useI18n = () => useContext(I18n);

/**
 * Mensaje de error en el idioma del usuario. Los errores conocidos (sesión, pago,
 * límites, créditos) se traducen; el resto muestra el texto original.
 */
export function friendlyError(t: T, status: number | null, raw: string): string {
  if (/insuficientes|No te quedan créditos/i.test(raw)) return t("err.noCredits");
  if (status === 401) return t("err.login");
  if (status === 402) return t("err.unpaid");
  if (status === 429) return t("err.rate");
  if (status === 503) return t("err.unavailable");
  if (status && status >= 500) return t("err.server", { status });
  return raw;
}
