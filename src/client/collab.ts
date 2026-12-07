import type {
  CollaboratorRole,
  DeckManifest,
  InlineComment,
  InviteLocale,
  PresenceUser,
  PublicCollaborator,
  SlideWithHtml,
} from "../shared/schema.js";
import { escapeHtml } from "../shared/utils.js";
import {
  acceptInviteToken,
  formatRelativeTime,
  inviteCollaborator,
  listCollaborators,
  type MailStatus,
  previewInviteEmail,
  previewInviteToken,
  resendCollaboratorInvite,
  revokeCollaborator,
  sendPresence,
  setActiveCollabSessionId,
  updateCollaboratorRole,
} from "./api.js";

export interface CollabCallbacks {
  onPresence?: (users: PresenceUser[]) => void;
  onSlideUpdated?: (payload: {
    slide: SlideWithHtml;
    manifest?: DeckManifest;
    sourceSessionId?: string;
  }) => void;
  onSlideCreated?: (payload: {
    slide: SlideWithHtml;
    manifest?: DeckManifest;
    sourceSessionId?: string;
  }) => void;
  onSlideDeleted?: (payload: {
    slideId: string;
    manifest?: DeckManifest;
    sourceSessionId?: string;
  }) => void;
  onSlidesReordered?: (payload: {
    slides: DeckManifest["slides"];
    manifest?: DeckManifest;
    sourceSessionId?: string;
  }) => void;
  onDeckUpdated?: (payload: {
    manifest: DeckManifest;
    deckCss?: string;
    themeCss?: string;
    sourceSessionId?: string;
  }) => void;
  onCommentAdded?: (payload: { comment: InlineComment; sourceSessionId?: string }) => void;
  onCommentUpdated?: (payload: { comment: InlineComment; sourceSessionId?: string }) => void;
  onCommentDeleted?: (payload: { id: string; sourceSessionId?: string }) => void;
  onSyncImported?: (payload: { slug: string; manifest?: DeckManifest }) => void;
  onCollaboratorRevoked?: (payload: { collaboratorId: string }) => void;
  onConnectionChange?: (connected: boolean) => void;
}

function createTabSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `sess_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
}

export class DeckCollabClient {
  readonly slug: string;
  readonly sessionId: string;
  private callbacks: CollabCallbacks = {};
  private eventSource: EventSource | null = null;
  private heartbeatTimer: number | null = null;
  private currentSlideId: string | null = null;
  private currentMode: "viewing" | "editing" = "viewing";
  private presenceUsers: PresenceUser[] = [];
  private destroyed = false;

  constructor(slug: string, callbacks: CollabCallbacks = {}) {
    this.slug = slug;
    this.sessionId = createTabSessionId();
    this.callbacks = callbacks;
  }

  setCallbacks(callbacks: CollabCallbacks): void {
    this.callbacks = callbacks;
  }

  getPresenceUsers(): PresenceUser[] {
    return this.presenceUsers;
  }

  getOtherPresenceUsers(): PresenceUser[] {
    return this.presenceUsers.filter((u) => u.sessionId !== this.sessionId);
  }

  start(): void {
    if (this.destroyed || this.eventSource) return;
    setActiveCollabSessionId(this.sessionId);

    const url = `/api/decks/${encodeURIComponent(this.slug)}/collab/stream?sessionId=${encodeURIComponent(
      this.sessionId,
    )}`;
    const es = new EventSource(url, { withCredentials: true });
    this.eventSource = es;

    es.onopen = () => {
      this.callbacks.onConnectionChange?.(true);
      void this.pushPresence();
    };

    es.onerror = () => {
      this.callbacks.onConnectionChange?.(false);
    };

    const parseJson = <T>(ev: MessageEvent): T | null => {
      try {
        return JSON.parse(String(ev.data)) as T;
      } catch {
        return null;
      }
    };

    es.addEventListener("presence", (ev) => {
      const data = parseJson<{ users?: PresenceUser[] }>(ev as MessageEvent);
      if (data?.users) {
        this.presenceUsers = data.users;
        this.callbacks.onPresence?.(data.users);
      }
    });

    es.addEventListener("slide_updated", (ev) => {
      const data = parseJson<{
        slide: SlideWithHtml;
        manifest?: DeckManifest;
        sourceSessionId?: string;
      }>(ev as MessageEvent);
      if (data && data.sourceSessionId !== this.sessionId) {
        this.callbacks.onSlideUpdated?.(data);
      }
    });

    es.addEventListener("slide_created", (ev) => {
      const data = parseJson<{
        slide: SlideWithHtml;
        manifest?: DeckManifest;
        sourceSessionId?: string;
      }>(ev as MessageEvent);
      if (data && data.sourceSessionId !== this.sessionId) {
        this.callbacks.onSlideCreated?.(data);
      }
    });

    es.addEventListener("slide_deleted", (ev) => {
      const data = parseJson<{
        slideId: string;
        manifest?: DeckManifest;
        sourceSessionId?: string;
      }>(ev as MessageEvent);
      if (data && data.sourceSessionId !== this.sessionId) {
        this.callbacks.onSlideDeleted?.(data);
      }
    });

    es.addEventListener("slides_reordered", (ev) => {
      const data = parseJson<{
        slides: DeckManifest["slides"];
        manifest?: DeckManifest;
        sourceSessionId?: string;
      }>(ev as MessageEvent);
      if (data && data.sourceSessionId !== this.sessionId) {
        this.callbacks.onSlidesReordered?.(data);
      }
    });

    es.addEventListener("deck_updated", (ev) => {
      const data = parseJson<{
        manifest: DeckManifest;
        deckCss?: string;
        themeCss?: string;
        sourceSessionId?: string;
      }>(ev as MessageEvent);
      if (data && data.sourceSessionId !== this.sessionId) {
        this.callbacks.onDeckUpdated?.(data);
      }
    });

    es.addEventListener("comment_added", (ev) => {
      const data = parseJson<{ comment: InlineComment; sourceSessionId?: string }>(ev as MessageEvent);
      if (data && data.sourceSessionId !== this.sessionId) {
        this.callbacks.onCommentAdded?.(data);
      }
    });

    es.addEventListener("comment_updated", (ev) => {
      const data = parseJson<{ comment: InlineComment; sourceSessionId?: string }>(ev as MessageEvent);
      if (data && data.sourceSessionId !== this.sessionId) {
        this.callbacks.onCommentUpdated?.(data);
      }
    });

    es.addEventListener("comment_deleted", (ev) => {
      const data = parseJson<{ id: string; sourceSessionId?: string }>(ev as MessageEvent);
      if (data && data.sourceSessionId !== this.sessionId) {
        this.callbacks.onCommentDeleted?.(data);
      }
    });

    es.addEventListener("sync_imported", (ev) => {
      const data = parseJson<{ slug: string; manifest?: DeckManifest }>(ev as MessageEvent);
      if (data) this.callbacks.onSyncImported?.(data);
    });

    es.addEventListener("collaborator_revoked", (ev) => {
      const data = parseJson<{ collaboratorId: string }>(ev as MessageEvent);
      if (data) this.callbacks.onCollaboratorRevoked?.(data);
    });

    void this.pushPresence();
    this.heartbeatTimer = window.setInterval(() => {
      void this.pushPresence();
    }, 15_000);

    window.addEventListener("pagehide", this.handlePageHide);
  }

  updateState(slideId: string | null, mode: "viewing" | "editing"): void {
    const changed = this.currentSlideId !== slideId || this.currentMode !== mode;
    this.currentSlideId = slideId;
    this.currentMode = mode;
    if (changed && !this.destroyed) {
      void this.pushPresence();
    }
  }

  private async pushPresence(): Promise<void> {
    if (this.destroyed) return;
    try {
      const res = await sendPresence(this.slug, {
        sessionId: this.sessionId,
        slideId: this.currentSlideId,
        mode: this.currentMode,
      });
      this.presenceUsers = res.users;
      this.callbacks.onPresence?.(res.users);
    } catch {
      // Transient heartbeat failures recover on next interval
    }
  }

  private handlePageHide = (): void => {
    try {
      const url = `/api/decks/${encodeURIComponent(this.slug)}/collab/presence`;
      const blob = new Blob(
        [JSON.stringify({ sessionId: this.sessionId, leave: true })],
        { type: "text/plain" },
      );
      navigator.sendBeacon?.(url, blob);
    } catch {
      // ignore beacon errors
    }
  };

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    window.removeEventListener("pagehide", this.handlePageHide);
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.eventSource) {
      this.eventSource.close();
      this.eventSource = null;
    }
    setActiveCollabSessionId(null);
    void sendPresence(this.slug, { sessionId: this.sessionId, leave: true }).catch(() => undefined);
  }
}

export function getInitials(nameOrEmail: string): string {
  const parts = nameOrEmail
    .trim()
    .split(/[\s@._-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function openCollaboratorsModal(params: {
  slug: string;
  deckTitle: string;
  slides: DeckManifest["slides"];
  presenceUsers: PresenceUser[];
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}): () => void {
  const { slug, deckTitle, slides, presenceUsers, onNotify } = params;
  const slideIndexById = new Map(slides.map((s, idx) => [s.id, idx + 1]));

  const backdrop = document.createElement("div");
  backdrop.className = "dm-ui-modal-backdrop";

  backdrop.innerHTML = `
    <div class="dm-ui-modal dm-ui-modal--lg" style="width:min(760px,100%)">
      <div class="dm-ui-modal-header">
        <div>
          <h3 class="dm-ui-modal-title">Collaborators &amp; Email Invites</h3>
          <div class="dm-ui-hint" style="font-size:11.5px;margin-top:2px">${escapeHtml(deckTitle)}</div>
        </div>
        <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--ghost" data-close>✕</button>
      </div>
      <div class="dm-ui-modal-body" style="display:flex;flex-direction:column;gap:16px">
        <form data-invite-form class="dm-ui-section-card" style="margin:0">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap">
            <div class="dm-ui-section-title" style="margin:0">Invite Person to Collaborate</div>
            <div style="display:inline-flex;align-items:center;gap:4px">
              <span class="dm-ui-hint" style="font-size:11px;margin-right:4px">Email language:</span>
              <button type="button" class="dm-ui-btn dm-ui-btn--xs is-active" data-locale="en">English</button>
              <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-locale="de">Deutsch</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 180px;gap:10px;margin-bottom:10px">
            <div>
              <label class="dm-ui-label" style="margin-bottom:4px">Email Address</label>
              <input class="dm-ui-input" name="email" type="email" placeholder="colleague@company.com" required />
            </div>
            <div>
              <label class="dm-ui-label" style="margin-bottom:4px">Role</label>
              <select class="dm-ui-select" name="role">
                <option value="editor">Editor (Co-edit &amp; Pins)</option>
                <option value="reviewer">Reviewer (View &amp; Pins)</option>
              </select>
            </div>
          </div>

          <div class="dm-ui-field" style="margin-bottom:12px">
            <label class="dm-ui-label">Personal Note (optional)</label>
            <input class="dm-ui-input" name="message" type="text" placeholder="Hey, let's polish the slides together before the talk!" />
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span class="dm-ui-hint" style="font-size:11.5px" data-mail-status>Checking mail transport...</span>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-toggle-preview>Preview Email (EN / DE)</button>
              <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-create-link>Create Magic Link Only</button>
              <button type="submit" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-send-invite>Send Invite</button>
            </div>
          </div>

          <div data-created-link style="display:none;margin-top:12px"></div>
          <div data-preview-box style="display:none;margin-top:12px"></div>
        </form>

        <div>
          <div class="dm-ui-section-title" style="margin-bottom:8px">Active Invites &amp; Collaborators</div>
          <div data-collab-list class="dm-ui-comment-list">
            <div class="dm-ui-hint">Loading collaborators...</div>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const form = backdrop.querySelector("[data-invite-form]") as HTMLFormElement;
  const emailInput = form.querySelector("input[name='email']") as HTMLInputElement;
  const roleSelect = form.querySelector("select[name='role']") as HTMLSelectElement;
  const messageInput = form.querySelector("input[name='message']") as HTMLInputElement;
  const mailStatusEl = form.querySelector("[data-mail-status]") as HTMLElement;
  const createdLinkEl = form.querySelector("[data-created-link]") as HTMLElement;
  const previewBoxEl = form.querySelector("[data-preview-box]") as HTMLElement;
  const sendBtn = form.querySelector("[data-send-invite]") as HTMLButtonElement;
  const linkOnlyBtn = form.querySelector("[data-create-link]") as HTMLButtonElement;
  const listEl = backdrop.querySelector("[data-collab-list]") as HTMLElement;

  let locale: InviteLocale = "en";
  let previewOpen = false;
  let mailStatus: MailStatus = { configured: false, provider: "none", from: "" };
  let collaborators: PublicCollaborator[] = [];

  const close = () => {
    window.removeEventListener("keydown", onEsc);
    backdrop.remove();
  };
  const onEsc = (e: KeyboardEvent) => {
    if (e.key === "Escape") close();
  };
  window.addEventListener("keydown", onEsc);
  backdrop.querySelector("[data-close]")?.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const renderMailStatusLabel = () => {
    if (mailStatus.configured) {
      mailStatusEl.textContent = `Mail ready via ${mailStatus.provider.toUpperCase()} (${mailStatus.from})`;
      sendBtn.textContent = locale === "de" ? "Einladung per Mail senden" : "Send Email Invite";
    } else {
      mailStatusEl.textContent = "SMTP/Resend not configured — invites generate a copyable Magic Link.";
      sendBtn.textContent = "Create Magic Link";
    }
  };

  const refreshEmailPreview = async () => {
    if (!previewOpen) return;
    try {
      const prev = await previewInviteEmail(slug, {
        email: emailInput.value.trim() || "colleague@example.com",
        role: roleSelect.value as CollaboratorRole,
        locale,
        message: messageInput.value,
      });
      previewBoxEl.style.display = "block";
      previewBoxEl.innerHTML = `
        <div class="dm-ui-info-banner" style="margin-bottom:8px;font-size:12px">
          <b>Subject (${locale.toUpperCase()}):</b> ${escapeHtml(prev.subject)}
        </div>
        <iframe class="dm-ui-mail-preview-frame" sandbox="" title="Invitation email preview"></iframe>
      `;
      const iframe = previewBoxEl.querySelector("iframe") as HTMLIFrameElement;
      iframe.srcdoc = prev.html;
    } catch (err) {
      previewBoxEl.style.display = "block";
      previewBoxEl.innerHTML = `<div class="dm-ui-error-banner">${escapeHtml(
        err instanceof Error ? err.message : "Failed to render email preview",
      )}</div>`;
    }
  };

  form.querySelectorAll<HTMLButtonElement>("[data-locale]").forEach((btn) => {
    btn.addEventListener("click", () => {
      locale = btn.dataset.locale as InviteLocale;
      form.querySelectorAll<HTMLButtonElement>("[data-locale]").forEach((b) =>
        b.classList.toggle("is-active", b.dataset.locale === locale),
      );
      renderMailStatusLabel();
      void refreshEmailPreview();
    });
  });

  roleSelect.addEventListener("change", () => void refreshEmailPreview());
  messageInput.addEventListener("input", () => {
    if (previewOpen) void refreshEmailPreview();
  });

  form.querySelector("[data-toggle-preview]")?.addEventListener("click", () => {
    previewOpen = !previewOpen;
    if (!previewOpen) {
      previewBoxEl.style.display = "none";
    } else {
      void refreshEmailPreview();
    }
  });

  const renderCollaborators = () => {
    if (collaborators.length === 0) {
      listEl.innerHTML = `<div class="dm-ui-hint" style="padding:12px 0">No collaborators invited yet. Enter an email above to invite co-editors or reviewers.</div>`;
      return;
    }

    listEl.innerHTML = "";
    for (const c of collaborators) {
      const online = presenceUsers.find((p) => p.actorId === c.id);
      const slideNum = online?.slideId ? slideIndexById.get(online.slideId) : undefined;
      const row = document.createElement("div");
      row.className = "dm-ui-collab-row";
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;min-width:0;flex:1">
          <span class="dm-ui-avatar" style="background:${escapeHtml(c.color)}">${escapeHtml(getInitials(c.name || c.email))}</span>
          <div style="min-width:0">
            <div style="font-size:13px;font-weight:700;color:var(--dm-ui-text-strong);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
              ${escapeHtml(c.name || c.email)} <span class="dm-ui-hint" style="font-weight:400">(${escapeHtml(c.email)})</span>
            </div>
            <div class="dm-ui-hint" style="font-size:11.5px">
              ${
                online
                  ? `<span style="color:var(--dm-ui-saved-text);font-weight:600">● Online${
                      slideNum ? ` on Slide ${slideNum}` : ""
                    }${online.mode === "editing" ? " (editing)" : ""}</span>`
                  : c.acceptedAt
                    ? `Joined · ${escapeHtml(formatRelativeTime(c.acceptedAt))}`
                    : `Pending invite (${c.locale.toUpperCase()}) · ${escapeHtml(formatRelativeTime(c.createdAt))}`
              }
            </div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:6px;flex:none">
          <select class="dm-ui-select" style="width:110px;padding:4px 8px;font-size:12px" data-role-select="${escapeHtml(c.id)}">
            <option value="editor" ${c.role === "editor" ? "selected" : ""}>Editor</option>
            <option value="reviewer" ${c.role === "reviewer" ? "selected" : ""}>Reviewer</option>
          </select>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs" data-resend="${escapeHtml(c.id)}" title="New magic link / resend email">New Link</button>
          <button type="button" class="dm-ui-btn dm-ui-btn--xs dm-ui-btn--danger" data-revoke="${escapeHtml(c.id)}">Revoke</button>
        </div>
      `;

      const rSel = row.querySelector(`[data-role-select='${c.id}']`) as HTMLSelectElement;
      rSel.addEventListener("change", async () => {
        try {
          await updateCollaboratorRole(slug, c.id, rSel.value as CollaboratorRole);
          c.role = rSel.value as CollaboratorRole;
          onNotify(`Updated role for ${c.email} to ${c.role}`, "success");
        } catch (err) {
          rSel.value = c.role;
          onNotify(err instanceof Error ? err.message : "Failed to update role", "error");
        }
      });

      row.querySelector(`[data-resend='${c.id}']`)?.addEventListener("click", async () => {
        try {
          const res = await resendCollaboratorInvite(slug, c.id, {
            locale,
            message: messageInput.value,
          });
          showInviteResultBanner(res.inviteUrl, res.emailSent, res.mailError);
          await load();
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Failed to resend invite", "error");
        }
      });

      row.querySelector(`[data-revoke='${c.id}']`)?.addEventListener("click", async () => {
        try {
          await revokeCollaborator(slug, c.id);
          collaborators = collaborators.filter((x) => x.id !== c.id);
          renderCollaborators();
          onNotify(`Revoked access for ${c.email}`, "info");
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Failed to revoke invite", "error");
        }
      });

      listEl.appendChild(row);
    }
  };

  const showInviteResultBanner = (inviteUrl: string, emailSent: boolean, mailError?: string) => {
    createdLinkEl.style.display = "block";
    createdLinkEl.innerHTML = `
      <div class="${mailError ? "dm-ui-warn-banner" : "dm-ui-info-banner"}" style="display:flex;flex-direction:column;gap:8px">
        <div style="font-weight:700">
          ${
            emailSent
              ? "Invitation email sent! Personal Magic Link:"
              : mailError
                ? `Email dispatch failed (${escapeHtml(mailError)}) — copy Magic Link below:`
                : "Personal Magic Link ready (copy & share directly):"
          }
        </div>
        <div style="display:flex;gap:6px">
          <input class="dm-ui-input dm-ui-mono" style="font-size:11.5px" type="text" readonly value="${escapeHtml(inviteUrl)}" data-invite-url-out />
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-copy-invite-url>Copy</button>
        </div>
      </div>
    `;
    const copyBtn = createdLinkEl.querySelector("[data-copy-invite-url]") as HTMLButtonElement;
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(inviteUrl);
        onNotify("Magic invite link copied", "success");
      } catch {
        const inp = createdLinkEl.querySelector("[data-invite-url-out]") as HTMLInputElement;
        inp.select();
        document.execCommand("copy");
        onNotify("Magic invite link copied", "success");
      }
    });
  };

  const submitInvite = async (sendEmail: boolean) => {
    if (!emailInput.reportValidity()) return;
    sendBtn.disabled = true;
    linkOnlyBtn.disabled = true;
    try {
      const res = await inviteCollaborator(slug, {
        email: emailInput.value.trim(),
        role: roleSelect.value as CollaboratorRole,
        locale,
        message: messageInput.value,
        sendEmail,
      });
      showInviteResultBanner(res.inviteUrl, res.emailSent, res.mailError);
      onNotify(
        res.emailSent
          ? `Invitation email sent to ${res.collaborator.email}`
          : `Magic invite created for ${res.collaborator.email}`,
        "success",
      );
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to create invite", "error");
    } finally {
      sendBtn.disabled = false;
      linkOnlyBtn.disabled = false;
    }
  };

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void submitInvite(true);
  });
  linkOnlyBtn.addEventListener("click", () => {
    void submitInvite(false);
  });

  const load = async () => {
    try {
      const data = await listCollaborators(slug);
      collaborators = data.collaborators;
      mailStatus = data.mailStatus;
      renderMailStatusLabel();
      renderCollaborators();
    } catch (err) {
      listEl.innerHTML = `<div class="dm-ui-error-banner">${escapeHtml(
        err instanceof Error ? err.message : "Failed to load collaborators",
      )}</div>`;
    }
  };

  void load();
  requestAnimationFrame(() => emailInput.focus());
  return close;
}

export async function openInviteAcceptModal(params: {
  slug: string;
  token: string;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}): Promise<{ accepted: boolean; redirectUrl?: string }> {
  const { slug, token, onNotify } = params;
  const backdrop = document.createElement("div");
  backdrop.className = "dm-ui-modal-backdrop";

  backdrop.innerHTML = `
    <div class="dm-ui-modal" style="width:min(460px,100%)">
      <div class="dm-ui-modal-header">
        <h3 class="dm-ui-modal-title">DeckMaster Invitation</h3>
      </div>
      <div class="dm-ui-modal-body" data-body>
        <div class="dm-ui-hint">Validating personal invitation...</div>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);

  try {
    const info = await previewInviteToken(slug, token);
    const isDe = info.locale === "de";
    const isEditor = info.role === "editor";
    const bodyEl = backdrop.querySelector("[data-body]") as HTMLElement;

    bodyEl.innerHTML = `
      <p class="dm-ui-hint" style="margin-top:0;font-size:13.5px;color:var(--dm-ui-text)">
        ${
          isDe
            ? `<b>${escapeHtml(info.invitedBy)}</b> hat dich eingeladen (${
                isEditor ? "<b>Editor</b> — live bearbeiten" : "<b>Reviewer</b> — ansehen &amp; Pins setzen"
              }):`
            : `<b>${escapeHtml(info.invitedBy)}</b> invited you as ${
                isEditor ? "<b>Editor</b> (live co-editing)" : "<b>Reviewer</b> (view &amp; comment pins)"
              }:`
        }
      </p>
      <div class="dm-ui-section-card" style="margin-bottom:14px">
        <div style="font-size:15px;font-weight:700;color:var(--dm-ui-text-strong)">${escapeHtml(info.deckTitle)}</div>
        <div class="dm-ui-hint" style="margin-top:3px">${info.slideCount} slides · ${escapeHtml(info.email)}</div>
      </div>
      <form data-accept-form>
        <div class="dm-ui-field" style="margin-bottom:14px">
          <label class="dm-ui-label">${isDe ? "Dein Anzeigename im Studio" : "Your Display Name"}</label>
          <input class="dm-ui-input" name="name" type="text" value="${escapeHtml(info.name)}" required maxlength="120" />
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="submit" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--primary" data-accept-btn>
            ${
              isDe
                ? isEditor
                  ? "Annehmen &amp; Studio öffnen →"
                  : "Annehmen &amp; Präsentation öffnen →"
                : isEditor
                  ? "Accept &amp; Open Studio →"
                  : "Accept &amp; View Presentation →"
            }
          </button>
        </div>
      </form>
    `;

    const acceptForm = bodyEl.querySelector("[data-accept-form]") as HTMLFormElement;
    const nameInput = acceptForm.querySelector("input[name='name']") as HTMLInputElement;
    const acceptBtn = acceptForm.querySelector("[data-accept-btn]") as HTMLButtonElement;
    nameInput.focus();

    return await new Promise<{ accepted: boolean; redirectUrl?: string }>((resolve) => {
      acceptForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        acceptBtn.disabled = true;
        try {
          const accepted = await acceptInviteToken(slug, token, nameInput.value.trim());
          backdrop.remove();
          onNotify(isDe ? "Einladung angenommen" : "Invitation accepted", "success");
          resolve({ accepted: true, redirectUrl: accepted.redirectUrl });
        } catch (err) {
          acceptBtn.disabled = false;
          onNotify(err instanceof Error ? err.message : "Failed to accept invite", "error");
        }
      });
    });
  } catch (err) {
    const bodyEl = backdrop.querySelector("[data-body]") as HTMLElement;
    bodyEl.innerHTML = `
      <div class="dm-ui-error-banner" style="margin-bottom:14px">${escapeHtml(
        err instanceof Error ? err.message : "Invite link is invalid or expired.",
      )}</div>
      <div style="display:flex;justify-content:flex-end">
        <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-dismiss>Continue</button>
      </div>
    `;
    return await new Promise<{ accepted: boolean }>((resolve) => {
      bodyEl.querySelector("[data-dismiss]")?.addEventListener("click", () => {
        backdrop.remove();
        resolve({ accepted: false });
      });
    });
  }
}
