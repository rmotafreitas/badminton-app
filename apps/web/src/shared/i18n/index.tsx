import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { ptPT } from "@/shared/i18n/pt-PT";
import { enUS } from "@/shared/i18n/en-US";
import { uiEnUS, uiPtPT } from "@/shared/i18n/ui";

export type Dictionary = typeof ptPT & { ui: typeof uiEnUS };
export type Language = "pt-PT" | "en-US";

const STORAGE_KEY = "badminton-lang";

/** The language chosen on this device, readable before (and outside) the provider. */
export function getInitialLang(): Language {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === "pt-PT" || stored === "en-US") return stored;
  } catch {}
  // The clubs are in Portugal: Portuguese unless someone picks English in the account menu.
  return "pt-PT";
}

interface LangContextValue {
  lang: Language;
  dict: Dictionary;
  setLanguage: (l: Language) => void;
}

const LangContext = createContext<LangContextValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<Language>(getInitialLang);
  // Screen readers, hyphenation and the browser's translate prompt read it.
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const setLanguage = useCallback((l: Language) => {
    setLang(l);
    try { localStorage.setItem(STORAGE_KEY, l); } catch {}
  }, []);

  const dict: Dictionary = lang === "pt-PT" ? { ...ptPT, ui: uiPtPT } : { ...enUS, ui: uiEnUS };

  return (
    <LangContext.Provider value={{ lang, dict, setLanguage }}>
      {children}
    </LangContext.Provider>
  );
}

export function useDictionary(): Dictionary {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error("useDictionary must be used within LanguageProvider");
  return ctx.dict;
}

const uiFor = (lang: Language) => (lang === "pt-PT" ? uiPtPT : uiEnUS);

/** The UI strings outside React (the "new version" toast is raised by the service worker's events). */
export const storedUi = () => uiFor(getInitialLang());

/**
 * The UI strings for the base components (a dialog's close button, a spinner), which can also render before the
 * provider is up: they then use the language stored on the device instead of throwing.
 */
export function useUi(): typeof uiEnUS {
  const ctx = useContext(LangContext);
  return ctx ? ctx.dict.ui : storedUi();
}

export function useLanguage() {
  const ctx = useContext(LangContext);
  if (!ctx) throw new Error("useLanguage must be used within LanguageProvider");
  return { lang: ctx.lang, setLanguage: ctx.setLanguage };
}
