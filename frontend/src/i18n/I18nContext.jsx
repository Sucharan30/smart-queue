import React, { createContext, useContext, useState, useMemo } from 'react';
import { getTranslation, interpolate, SUPPORTED_LANGUAGES } from './translations';

const STORAGE_KEY = 'cow_selected_language';
const VALID_LANGS = new Set(['en', 'hi', 'mr']);

const I18nContext = createContext(null);

export function I18nProvider({ children }) {
  const [language, setLanguageState] = useState(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
      return saved && VALID_LANGS.has(saved) ? saved : 'en';
    } catch {
      return 'en';
    }
  });

  const setLanguage = (nextLang) => {
    const normalized = VALID_LANGS.has(nextLang) ? nextLang : 'en';
    setLanguageState(normalized);
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(STORAGE_KEY, normalized);
      }
    } catch {
      // Ignore storage quota or SSR errors
    }
  };

  const value = useMemo(() => {
    const dict = getTranslation(language);
    return {
      language,
      setLanguage,
      dict,
      supportedLanguages: SUPPORTED_LANGUAGES,
      format: interpolate,
    };
  }, [language]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      language: 'en',
      setLanguage: () => {},
      dict: getTranslation('en'),
      supportedLanguages: SUPPORTED_LANGUAGES,
      format: interpolate,
    };
  }
  return ctx;
}
