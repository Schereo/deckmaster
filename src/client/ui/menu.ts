import { escapeHtml } from "../../shared/utils.js";
import { icon, type IconName } from "./icons.js";

export type MenuItem =
  | { separator: true }
  | {
      separator?: false;
      label: string;
      description?: string;
      icon?: IconName;
      /** Short trailing text, e.g. a keyboard shortcut. */
      hint?: string;
      checked?: boolean;
      danger?: boolean;
      onSelect: () => void;
    };

export interface MenuOptions {
  /** Which anchor edge the menu lines up with. */
  align?: "start" | "end";
  /** Preferred side; flips automatically when there is no room. */
  placement?: "bottom" | "top";
  minWidth?: number;
  onClose?: () => void;
}

let closeActiveMenu: (() => void) | null = null;

/**
 * Opens a dropdown menu anchored to `anchor`. Only one menu is open at a time.
 * Returns a function that closes it.
 */
export function openMenu(anchor: HTMLElement, items: MenuItem[], options: MenuOptions = {}): () => void {
  closeActiveMenu?.();

  const menu = document.createElement("div");
  menu.className = "dm-ui-menu";
  menu.setAttribute("role", "menu");
  if (options.minWidth) menu.style.minWidth = `${options.minWidth}px`;

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let closed = false;

  const close = (restoreFocus = false): void => {
    if (closed) return;
    closed = true;
    document.removeEventListener("pointerdown", handlePointerDown, true);
    document.removeEventListener("keydown", handleKeyDown, true);
    window.removeEventListener("resize", handleDismiss);
    anchor.setAttribute("aria-expanded", "false");
    menu.remove();
    if (closeActiveMenu === closeWithoutFocus) closeActiveMenu = null;
    if (restoreFocus && previousFocus?.isConnected) previousFocus.focus();
    options.onClose?.();
  };
  const closeWithoutFocus = (): void => close(false);
  const handleDismiss = (): void => close(false);

  for (const item of items) {
    if (item.separator) {
      const sep = document.createElement("div");
      sep.className = "dm-ui-menu-sep";
      sep.setAttribute("role", "separator");
      menu.appendChild(sep);
      continue;
    }

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `dm-ui-menu-item${item.danger ? " is-danger" : ""}`;
    btn.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemradio");
    if (item.checked !== undefined) btn.setAttribute("aria-checked", String(item.checked));
    btn.innerHTML = `
      ${item.icon ? `<span class="dm-ui-menu-icon">${icon(item.icon)}</span>` : ""}
      <span class="dm-ui-menu-text">
        <span class="dm-ui-menu-label">${escapeHtml(item.label)}</span>
        ${item.description ? `<span class="dm-ui-menu-sub">${escapeHtml(item.description)}</span>` : ""}
      </span>
      ${item.hint ? `<span class="dm-ui-menu-hint">${escapeHtml(item.hint)}</span>` : ""}
      ${item.checked ? `<span class="dm-ui-menu-check">${icon("check", 14)}</span>` : ""}
    `;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      close(false);
      item.onSelect();
    });
    menu.appendChild(btn);
  }

  const focusable = (): HTMLButtonElement[] =>
    Array.from(menu.querySelectorAll<HTMLButtonElement>(".dm-ui-menu-item"));

  function handlePointerDown(e: PointerEvent): void {
    const target = e.target as Node | null;
    if (target && (menu.contains(target) || anchor.contains(target))) return;
    close(false);
  }

  function handleKeyDown(e: KeyboardEvent): void {
    // The menu owns the keyboard while it is open: page-level shortcuts (slide
    // navigation, pin mode) must not fire underneath it. Default actions still
    // run, so Enter and Space activate the focused item.
    e.stopPropagation();
    const buttons = focusable();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      e.preventDefault();
      close(true);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (buttons.length === 0) return;
      const delta = e.key === "ArrowDown" ? 1 : -1;
      const next = index < 0 ? (delta > 0 ? 0 : buttons.length - 1) : (index + delta + buttons.length) % buttons.length;
      buttons[next].focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      buttons[e.key === "Home" ? 0 : buttons.length - 1]?.focus();
    } else if (e.key === "Tab") {
      close(false);
    }
  }

  document.body.appendChild(menu);

  const gap = 6;
  const edge = 8;
  const rect = anchor.getBoundingClientRect();
  // offsetWidth/Height ignore the entry animation's scale, unlike the bounding rect.
  const size = { width: menu.offsetWidth, height: menu.offsetHeight };
  // A floating bar can mark itself as the boundary, so its menus clear the
  // whole bar instead of overlapping its edge.
  const span = (anchor.closest<HTMLElement>("[data-menu-boundary]") ?? anchor).getBoundingClientRect();
  const fitsBelow = span.bottom + gap + size.height <= window.innerHeight - edge;
  const fitsAbove = span.top - gap - size.height >= edge;
  const above = options.placement === "top" ? fitsAbove || !fitsBelow : !fitsBelow && fitsAbove;
  const rawLeft = options.align === "start" ? rect.left : rect.right - size.width;
  const left = Math.max(edge, Math.min(window.innerWidth - size.width - edge, rawLeft));
  const top = above ? span.top - gap - size.height : span.bottom + gap;
  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(Math.max(edge, Math.min(window.innerHeight - size.height - edge, top)))}px`;
  menu.dataset.side = above ? "top" : "bottom";

  anchor.setAttribute("aria-haspopup", "menu");
  anchor.setAttribute("aria-expanded", "true");
  document.addEventListener("pointerdown", handlePointerDown, true);
  document.addEventListener("keydown", handleKeyDown, true);
  window.addEventListener("resize", handleDismiss);
  closeActiveMenu = closeWithoutFocus;

  (focusable().find((b) => b.getAttribute("aria-checked") === "true") ?? focusable()[0])?.focus();

  return closeWithoutFocus;
}

/** Toggles a menu on an anchor: a second click on the same anchor closes it. */
export function toggleMenu(anchor: HTMLElement, items: MenuItem[], options: MenuOptions = {}): void {
  if (anchor.getAttribute("aria-expanded") === "true") {
    closeActiveMenu?.();
    return;
  }
  openMenu(anchor, items, options);
}
