import { icon, type IconName } from "./ui/icons.js";
import { toggleMenu } from "./ui/menu.js";

export type UiTheme = "dark" | "light" | "decktron";
/** What the user picked: follow the system, or force one theme. */
export type UiThemePreference = UiTheme | "system";

const UI_THEME_STORAGE_KEY = "dm-ui-theme";
const listeners = new Set<(theme: UiTheme) => void>();
let initialized = false;

function isUiTheme(value: string | null | undefined): value is UiTheme {
  return value === "light" || value === "dark" || value === "decktron";
}

function readStoredTheme(): UiTheme | null {
  try {
    const raw = window.localStorage.getItem(UI_THEME_STORAGE_KEY);
    return isUiTheme(raw) ? raw : null;
  } catch {
    return null;
  }
}

function systemTheme(): UiTheme {
  try {
    if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
      return "light";
    }
  } catch {
    // Ignore matchMedia unavailability
  }
  return "dark";
}

export function resolveInitialUiTheme(): UiTheme {
  return readStoredTheme() ?? systemTheme();
}

export function applyUiTheme(theme: UiTheme): void {
  document.documentElement.dataset.uiTheme = theme;
  document.documentElement.style.colorScheme = theme === "light" ? "light" : "dark";
}

export function getUiTheme(): UiTheme {
  const active = document.documentElement.dataset.uiTheme;
  if (isUiTheme(active)) return active;
  return resolveInitialUiTheme();
}

export function getUiThemePreference(): UiThemePreference {
  return readStoredTheme() ?? "system";
}

function notify(theme: UiTheme): void {
  for (const listener of listeners) {
    listener(theme);
  }
}

export function setUiThemePreference(preference: UiThemePreference): void {
  try {
    if (preference === "system") {
      window.localStorage.removeItem(UI_THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(UI_THEME_STORAGE_KEY, preference);
    }
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
  const theme = preference === "system" ? systemTheme() : preference;
  applyUiTheme(theme);
  notify(theme);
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
        notify(next);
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

const PREFERENCES: Array<{ value: UiThemePreference; label: string; icon: IconName }> = [
  { value: "system", label: "System", icon: "monitor" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
  { value: "decktron", label: "Decktron", icon: "decktron" },
];

/**
 * Turns a button into the appearance switcher: it shows the active choice and
 * opens a System / Light / Dark / Decktron menu. Returns a cleanup function.
 */
export function bindThemeToggleButton(button: HTMLButtonElement): () => void {
  const sync = () => {
    const preference = getUiThemePreference();
    const current = PREFERENCES.find((p) => p.value === preference) ?? PREFERENCES[0];
    button.innerHTML = icon(current.icon);
    button.dataset.tip = `Appearance: ${current.label}`;
    button.setAttribute("aria-label", `Appearance: ${current.label}`);
  };

  sync();

  const handleClick = (e: MouseEvent) => {
    e.stopPropagation();
    const preference = getUiThemePreference();
    toggleMenu(
      button,
      PREFERENCES.map((p) => ({
        label: p.label,
        icon: p.icon,
        checked: p.value === preference,
        onSelect: () => setUiThemePreference(p.value),
      })),
      { align: "end", minWidth: 160 },
    );
  };
  button.addEventListener("click", handleClick);

  let unsub = () => {};
  unsub = subscribeUiTheme(() => {
    if (!button.isConnected) {
      unsub();
      return;
    }
    sync();
  });

  return () => {
    button.removeEventListener("click", handleClick);
    unsub();
  };
}
