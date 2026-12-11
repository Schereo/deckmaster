import { AuthStatus, getAuthStatus, login } from "./api.js";
import { openInviteAcceptModal } from "./collab.js";
import { initUiTheme } from "./ui-theme.js";
import { icon, type IconName } from "./ui/icons.js";
import type { NotifyKind, NotifyOptions } from "./ui/notify.js";
import { enhanceModal } from "./ui/modal.js";
import { DashboardView } from "./views/dashboard.js";
import { PlayerView } from "./views/player.js";

initUiTheme();

const appRoot = document.getElementById("app") as HTMLElement;

const toastStack = document.createElement("div");
toastStack.className = "dm-ui-toast-stack";
toastStack.setAttribute("role", "status");
toastStack.setAttribute("aria-live", "polite");
document.body.appendChild(toastStack);

const TOAST_ICONS: Record<NotifyKind, IconName> = {
  info: "info",
  success: "check",
  error: "alert",
};

/** A step of a longer task that has not finished yet stays up at most this long. */
const TOAST_PENDING_MAX_MS = 120_000;
const toastTimers = new WeakMap<HTMLElement, number>();

/**
 * Shows a short message. Messages with the same `id` share one toast that
 * is updated in place, e.g. "Rendering slide 3 of 19…" counting up with a
 * progress bar (`progress` 0–1). An info message with an id stays until the
 * next message for that id; success and error close it as usual.
 */
function showToast(msg: string, kind: NotifyKind = "info", options: NotifyOptions = {}): void {
  const { id, progress } = options;
  const existing = id
    ? [...toastStack.querySelectorAll<HTMLElement>(".dm-ui-toast[data-toast-id]")].find(
        (el) => el.dataset.toastId === id && !el.classList.contains("is-leaving"),
      )
    : undefined;
  // Kept across updates, so the bar grows smoothly instead of being redrawn.
  const bar = existing?.querySelector<HTMLElement>(".dm-ui-toast-progress") ?? null;
  const toast = existing ?? document.createElement("div");
  toast.className = `dm-ui-toast dm-ui-toast--${kind}`;
  if (id) toast.dataset.toastId = id;
  toast.innerHTML = icon(TOAST_ICONS[kind]);
  const text = document.createElement("span");
  text.textContent = msg;
  toast.appendChild(text);
  if (progress !== undefined && kind === "info") {
    const fill = bar ?? document.createElement("i");
    fill.className = "dm-ui-toast-progress";
    fill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
    toast.appendChild(fill);
  }
  if (!existing) toastStack.appendChild(toast);

  const previous = toastTimers.get(toast);
  if (previous !== undefined) window.clearTimeout(previous);
  const pending = Boolean(id) && kind === "info";
  toastTimers.set(
    toast,
    window.setTimeout(
      () => {
        toast.classList.add("is-leaving");
        window.setTimeout(() => toast.remove(), 220);
      },
      pending ? TOAST_PENDING_MAX_MS : kind === "error" ? 5200 : 3200,
    ),
  );
}

let cachedAuth: AuthStatus | null = null;

async function fetchAuthStatus(forceRefresh = false): Promise<AuthStatus> {
  if (!cachedAuth || forceRefresh) {
    try {
      cachedAuth = await getAuthStatus();
    } catch {
      cachedAuth = {
        authenticated: false,
        authConfigured: true,
        allowInsecureDev: false,
      };
    }
  }
  return cachedAuth;
}

function openLoginModal(): Promise<boolean> {
  return new Promise(async (resolve) => {
    const auth = await fetchAuthStatus(true);
    if (auth.authenticated) {
      resolve(true);
      return;
    }

    const backdrop = document.createElement("div");
    backdrop.className = "dm-ui-modal-backdrop";

    const feedbackBanner = !auth.authConfigured
      ? auth.allowInsecureDev
        ? `<div class="dm-ui-info-banner">
             No admin password is set (<code class="dm-ui-mono">DECKTRON_ADMIN_PASSWORD</code>). Local dev mode is on, so you can edit without signing in.
           </div>`
        : `<div class="dm-ui-warn-banner">
             The server has no admin password. Set <code class="dm-ui-mono">DECKTRON_ADMIN_PASSWORD</code> (or enable dev mode) before signing in.
           </div>`
      : "";

    backdrop.innerHTML = `
      <div class="dm-ui-modal dm-ui-modal--sm">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Sign in</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Close" data-close>${icon("x")}</button>
        </div>
        <form class="dm-ui-modal-body" data-form>
          ${feedbackBanner}
          ${
            auth.authConfigured
              ? `<div class="dm-ui-field">
                   <label class="dm-ui-label" for="dm-ui-login-password">Admin password</label>
                   <input class="dm-ui-input" id="dm-ui-login-password" name="password" type="password" autocomplete="current-password" required />
                 </div>`
              : ""
          }
          <div class="dm-ui-error-banner dm-ui-banner-gap" role="alert" hidden data-err></div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn" data-dismiss>${
            auth.authConfigured ? "Cancel" : "Close"
          }</button>
          ${
            auth.authConfigured
              ? `<button type="button" class="dm-ui-btn dm-ui-btn--primary" data-submit>Sign in</button>`
              : ""
          }
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const passwordInput = backdrop.querySelector<HTMLInputElement>("input[name='password']");
    const errEl = backdrop.querySelector("[data-err]") as HTMLElement;
    const submitBtn = backdrop.querySelector("[data-submit]") as HTMLButtonElement | null;
    const form = backdrop.querySelector("[data-form]") as HTMLFormElement;

    const close = (result: boolean) => {
      backdrop.remove();
      resolve(result);
    };

    // With no password configured there is nothing to sign in to: dev mode
    // already grants edit access, so dismissing counts as success there.
    const dismissResult = auth.allowInsecureDev && !auth.authConfigured;
    backdrop
      .querySelectorAll("[data-dismiss]")
      .forEach((btn) => btn.addEventListener("click", () => close(dismissResult)));
    enhanceModal(backdrop, () => close(dismissResult));

    passwordInput?.focus();

    const submit = async () => {
      if (!auth.authConfigured || !passwordInput) return;
      const password = passwordInput.value;
      if (!password) {
        passwordInput.focus();
        return;
      }

      errEl.hidden = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Signing in…";
      }

      try {
        await login(password);
        await fetchAuthStatus(true);
        showToast("Signed in", "success");
        close(true);
      } catch (err) {
        errEl.textContent = err instanceof Error ? err.message : "Authentication failed";
        errEl.hidden = false;
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Sign in";
        }
        passwordInput.select();
      }
    };

    submitBtn?.addEventListener("click", () => void submit());
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void submit();
    });
  });
}

type ActiveView = DashboardView | PlayerView;
let activeView: ActiveView | null = null;
let routeEpoch = 0;

async function renderRoute(): Promise<void> {
  const epoch = ++routeEpoch;
  if (activeView) {
    await activeView.destroy();
    activeView = null;
  }
  if (epoch !== routeEpoch) return;

  const pathname = window.location.pathname.replace(/\/+$/, "") || "/";
  const searchParams = new URLSearchParams(window.location.search);

  if (pathname === "/" || pathname === "/index.html") {
    activeView = new DashboardView(appRoot, {
      getAuthStatus: fetchAuthStatus,
      onOpenLogin: openLoginModal,
      onNavigate: navigate,
      onNotify: showToast,
    });
    return;
  }

  const slug = decodeURIComponent(pathname.slice(1).split("/")[0] || "");
  if (!slug) {
    navigate("/");
    return;
  }

  const inviteToken = searchParams.get("invite");
  if (inviteToken) {
    const inviteResult = await openInviteAcceptModal({
      slug,
      token: inviteToken,
      onNotify: showToast,
    });
    if (epoch !== routeEpoch) return;
    if (inviteResult.accepted) {
      const nextParams = new URLSearchParams(window.location.search);
      nextParams.delete("invite");
      if (inviteResult.redirectUrl) {
        const target = new URL(inviteResult.redirectUrl, window.location.origin);
        if (target.searchParams.has("edit")) {
          nextParams.set("edit", target.searchParams.get("edit") || "1");
        }
      }
      const nextSearch = nextParams.toString();
      const nextPath = `/${encodeURIComponent(slug)}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
      history.replaceState(null, "", nextPath);
      if (nextParams.has("edit")) {
        searchParams.set("edit", nextParams.get("edit") || "1");
      }
      searchParams.delete("invite");
    }
  }

  const token = searchParams.get("token") || undefined;
  const stacked = searchParams.has("all");
  const print = searchParams.has("print");
  const shareVariant = searchParams.get("variant") === "share";
  const startInEdit = searchParams.get("edit") === "1" || searchParams.has("edit");

  activeView = new PlayerView(appRoot, {
    slug,
    token,
    stacked,
    print,
    shareVariant,
    startInEdit,
    presenter: searchParams.get("presenter"),
    audience: searchParams.get("audience"),
    getAuthStatus: fetchAuthStatus,
    onRequireAuth: openLoginModal,
    onNavigate: navigate,
    onNotify: showToast,
  });
}

function navigate(path: string): void {
  const nextUrl = new URL(path, window.location.origin);
  if (
    nextUrl.pathname !== window.location.pathname ||
    nextUrl.search !== window.location.search ||
    nextUrl.hash !== window.location.hash
  ) {
    history.pushState(null, "", `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`);
  }
  void renderRoute();
}

window.addEventListener("popstate", () => {
  void renderRoute();
});

void renderRoute();
