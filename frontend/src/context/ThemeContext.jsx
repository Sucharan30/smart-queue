import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  THEME_STORAGE_KEY,
  VALID_THEMES,
  getStoredThemeMode,
  resolveEffectiveTheme,
  applyThemeToDocument,
} from '../utils/theme';

export { THEME_STORAGE_KEY, VALID_THEMES, resolveEffectiveTheme, applyThemeToDocument };

const ThemeContext = createContext({
  theme: 'system',
  resolvedTheme: 'light',
  setTheme: () => {},
});

export const ThemeProvider = ({ children }) => {
  const [theme, setThemeState] = useState(() => getStoredThemeMode());
  const [systemPrefersDark, setSystemPrefersDark] = useState(() => {
    try {
      return (
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
      );
    } catch {
      return false;
    }
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return undefined;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e) => setSystemPrefersDark(Boolean(e.matches));
    setSystemPrefersDark(Boolean(mq.matches));
    if (mq.addEventListener) {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  const resolvedTheme = resolveEffectiveTheme(theme, systemPrefersDark);

  useEffect(() => {
    applyThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  const setTheme = (nextTheme) => {
    const normalized = VALID_THEMES.includes(nextTheme) ? nextTheme : 'system';
    setThemeState(normalized);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
      }
    } catch {
      // Ignore storage failures
    }
  };

  return (
    <ThemeContext.Provider value={{ theme, resolvedTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
export default ThemeContext;
