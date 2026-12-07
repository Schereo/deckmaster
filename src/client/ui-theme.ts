export type UiTheme = "dark" | "light";

const UI_THEME_STORAGE_KEY = "dm-ui-theme";
const listeners = new Set<(theme: UiTheme) => void>();
let initialized = false;

function readStoredTheme(): UiTheme | null {
  try {
    const raw = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
    return raw === "light" || raw === "dark" ? raw : null;
  } catch {
    return null;
  }
}

export function resolveInitialUiTheme(): UiTheme {
  const stored = readStoredTheme();
  if (stored) return stored;
  try {
    if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
      return "light";
    }
  } catch {
    // Ignore matchMedia unavailability
  }
  return "dark";
}

export function applyUiTheme(theme: UiTheme): void {
  document.documentElement.dataset.uiTheme = theme;
  document.documentElement.style.colorScheme = theme;
}

export function getUiTheme(): UiTheme {
  const active = document.documentElement.dataset.uiTheme;
  if (active === "light" || active === "dark") return active;
  return resolveInitialUiTheme();
}

export function setUiTheme(theme: UiTheme): void {
  try {
    window.localStorage.setItem(UI_THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
  applyUiTheme(theme);
  for (const listener of listeners) {
    listener(theme);
  }
}

export function toggleUiTheme(): UiTheme {
  const next: UiTheme = getUiTheme() === "light" ? "dark" : "light";
  setUiTheme(next);
  return next;
}

export function initUiTheme(): UiTheme {
  const initial = resolveInitialUiTheme();
  applyUiTheme(initial);

  if (!initialized && typeof window !== "undefined" && window.matchMedia) {
    initialized = true;
    try {
      const mql = window.matchMedia("(prefers-color-scheme: light)");
      const handleSystemChange = (event: MediaQueryListEvent) => {
        if (readStoredTheme() !== null) return;
        const next: UiTheme = event.matches ? "light" : "dark";
        applyUiTheme(next);
        for (const listener of listeners) {
          listener(next);
        }
      };
      mql.addEventListener?.("change", handleSystemChange);
    } catch {
      // Ignore matchMedia listener errors
    }
  }

  return initial;
}

export function subscribeUiTheme(listener: (theme: UiTheme) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function themeToggleSvg(currentTheme: UiTheme): string {
  if (currentTheme === "light") {
    // Moon icon -> switch to Dark Mode
    return `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z"/>
      </svg>
    `.trim();
  }
  // Sun icon -> switch to Light Mode
  return `
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="4"/>
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>
    </svg>
  `.trim();
}

export function bindThemeToggleButton(button: HTMLButtonElement): () => void {
  const sync = (theme: UiTheme) => {
    button.innerHTML = themeToggleSvg(theme);
    const label = theme === "light" ? "Switch to Dark Mode" : "Switch to Light Mode";
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(theme === "light"));
  };

  sync(getUiTheme());

  const handleClick = (e: MouseEvent) => {
    e.stopPropagation();
    toggleUiTheme();
  };
  button.addEventListener("click", handleClick);

  let unsub = () => {};
  unsub = subscribeUiTheme((theme) => {
    if (!button.isConnected) {
      unsub();
      return;
    }
    sync(theme);
  });

  return () => {
    button.removeEventListener("click", handleClick);
    unsub();
  };
}
