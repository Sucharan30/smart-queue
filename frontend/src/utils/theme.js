export const THEME_STORAGE_KEY = 'cow_theme_mode';
export const VALID_THEMES = ['light', 'dark', 'system'];

export function getStoredThemeMode(storage = null) {
  try {
    const store = storage || (typeof window !== 'undefined' ? window.localStorage : null);
    if (!store) return 'system';
    const raw = store.getItem(THEME_STORAGE_KEY);
    return VALID_THEMES.includes(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function resolveEffectiveTheme(mode, systemPrefersDark = false) {
  if (mode === 'dark') return 'dark';
  if (mode === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function applyThemeToDocument(resolved) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (resolved === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}
