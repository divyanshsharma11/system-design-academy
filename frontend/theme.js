// Theme choice: "system" follows the device, "light" and "dark" force a theme. It is a display preference for this
// browser only, kept in localStorage; it is not part of the learner record, backups or exports.
const key = 'academy.theme.v1';
export const themes = [['system', 'System default'], ['light', 'Light'], ['dark', 'Dark']];
export const normalizeTheme = value => themes.some(([id]) => id === value) ? value : 'system';

export function readTheme() {
  try {
    return normalizeTheme(window.localStorage.getItem(key));
  } catch {
    return 'system';
  }
}

// "system" removes the attribute so the stylesheet follows prefers-color-scheme.
export function applyTheme(theme) {
  const root = document.documentElement;
  if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
  else delete root.dataset.theme;
}

export function saveTheme(theme) {
  const next = normalizeTheme(theme);
  try {
    if (next === 'system') window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, next);
  } catch {
    // The choice still applies for this visit when storage is unavailable.
  }
  applyTheme(next);
  return next;
}
