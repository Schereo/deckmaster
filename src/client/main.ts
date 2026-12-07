import { escapeHtml } from "../shared/utils.js";
import { AuthStatus, getAuthStatus, login } from "./api.js";
import { openInviteAcceptModal } from "./collab.js";
import { initUiTheme } from "./ui-theme.js";
import { DashboardView } from "./views/dashboard.js";
import { PlayerView } from "./views/player.js";

initUiTheme();

const appRoot = document.getElementById("app") as HTMLElement;

const toastStack = document.createElement("div");
toastStack.className = "dm-ui-toast-stack";
document.body.appendChild(toastStack);

function showToast(msg: string, kind: "info" | "success" | "error" = "info"): void {
  const toast = document.createElement("div");
  toast.className = `dm-ui-toast dm-ui-toast--${kind}`;
  toast.textContent = msg;
  toastStack.appendChild(toast);

  window.setTimeout(() => {
    toast.style.transition = "opacity 0.2s ease, transform 0.2s ease";
    toast.style.opacity = "0";
    toast.style.transform = "translateY(4px)";
    window.setTimeout(() => toast.remove(), 220);
  }, 3200);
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
        ? `<div class="dm-ui-info-banner" style="margin-bottom:14px">
             <b>Authentication is not configured</b> (<code class="dm-ui-mono">DECKMASTER_PASSWORD</code> is unset). Local insecure dev mode is active, so editing is enabled without signing in.
           </div>`
        : `<div class="dm-ui-warn-banner" style="margin-bottom:14px">
             <b>Authentication is not configured on the server.</b> Set the <code class="dm-ui-mono">DECKMASTER_PASSWORD</code> environment variable (or enable dev mode) before signing in.
           </div>`
      : "";

    backdrop.innerHTML = `
      <div class="dm-ui-modal" style="width:min(420px,100%)">
        <div class="dm-ui-modal-header">
          <h3 class="dm-ui-modal-title">Sign In to DeckMaster</h3>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
        </div>
        <form class="dm-ui-modal-body" data-form>
          ${feedbackBanner}
          <div class="dm-ui-field" style="margin-bottom:0">
            <label class="dm-ui-label">Studio Password</label>
            <input class="dm-ui-input" name="password" type="password" autocomplete="current-password" placeholder="Enter password" ${
              !auth.authConfigured ? "disabled" : "required"
            } />
          </div>
          <div class="dm-ui-error-banner" style="display:none;margin-top:12px" data-err></div>
        </form>
        <div class="dm-ui-modal-footer">
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-close>${
            auth.authConfigured ? "Cancel" : "Close"
          }</button>
          ${
            auth.authConfigured
              ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-submit>Sign In</button>`
              : ""
          }
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const passwordInput = backdrop.querySelector("input[name='password']") as HTMLInputElement;
    const errEl = backdrop.querySelector("[data-err]") as HTMLElement;
    const submitBtn = backdrop.querySelector("[data-submit]") as HTMLButtonElement | null;
    const form = backdrop.querySelector("[data-form]") as HTMLFormElement;

    const close = (result: boolean) => {
      backdrop.remove();
      resolve(result);
    };

    backdrop.querySelectorAll("[data-close]").forEach((btn) =>
      btn.addEventListener("click", () => close(auth.allowInsecureDev && !auth.authConfigured)),
    );
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) close(false);
    });

    if (auth.authConfigured) {
      requestAnimationFrame(() => passwordInput.focus());
    }

    const submit = async () => {
      if (!auth.authConfigured) return;
      const password = passwordInput.value;
      if (!password) {
        passwordInput.focus();
        return;
      }

      errEl.style.display = "none";
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Signing in...";
      }

      try {
        await login(password);
        await fetchAuthStatus(true);
        showToast("Signed in", "success");
        close(true);
      } catch (err) {
        errEl.innerHTML = escapeHtml(
          err instanceof Error ? err.message : "Authentication failed",
        );
        errEl.style.display = "block";
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = "Sign In";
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
  const startInEdit = searchParams.get("edit") === "1" || searchParams.has("edit");

  activeView = new PlayerView(appRoot, {
    slug,
    token,
    stacked,
    print,
    startInEdit,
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
