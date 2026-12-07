let modalSeq = 0;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface ModalBehaviorOptions {
  /** Close when the dimmed area around the dialog is clicked. Default true. */
  dismissOnBackdrop?: boolean;
  /**
   * Let key presses reach page-level shortcut handlers. Off by default, so
   * typing or pressing Space inside a dialog never flips a slide underneath.
   */
  allowGlobalKeys?: boolean;
}

/**
 * Adds the behavior every dialog shares to an already mounted
 * `.dm-ui-modal-backdrop`: dialog semantics, Escape, backdrop dismissal,
 * `[data-close]` buttons, a focus trap, and focus restore on close.
 *
 * `close` must remove the backdrop from the document.
 */
export function enhanceModal(
  backdrop: HTMLElement,
  close: () => void,
  options: ModalBehaviorOptions = {},
): void {
  const dialog = backdrop.querySelector<HTMLElement>(".dm-ui-modal");
  if (!dialog) return;

  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  if (!dialog.hasAttribute("tabindex")) dialog.tabIndex = -1;
  const title = dialog.querySelector<HTMLElement>(".dm-ui-modal-title");
  if (title) {
    if (!title.id) title.id = `dm-ui-modal-title-${++modalSeq}`;
    dialog.setAttribute("aria-labelledby", title.id);
  }

  backdrop.querySelectorAll("[data-close]").forEach((el) => el.addEventListener("click", () => close()));

  if (options.dismissOnBackdrop !== false) {
    // Only a press that starts *and* ends on the backdrop dismisses, so a text
    // selection dragged out of an input never closes the dialog.
    let pressedOnBackdrop = false;
    backdrop.addEventListener("pointerdown", (e) => {
      pressedOnBackdrop = e.target === backdrop;
    });
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop && pressedOnBackdrop) close();
      pressedOnBackdrop = false;
    });
  }

  backdrop.addEventListener("keydown", (e) => {
    if (!options.allowGlobalKeys) e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    const nodes = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null,
    );
    if (nodes.length === 0) {
      e.preventDefault();
      dialog.focus();
      return;
    }
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || active === dialog)) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  });

  // Callers usually focus their own first field; fall back to the dialog itself
  // so Escape and the focus trap work even in a dialog without inputs.
  requestAnimationFrame(() => {
    if (backdrop.isConnected && !dialog.contains(document.activeElement)) dialog.focus();
  });

  const observer = new MutationObserver(() => {
    if (backdrop.isConnected) return;
    observer.disconnect();
    if (previousFocus?.isConnected) previousFocus.focus();
  });
  observer.observe(document.body, { childList: true });
}
