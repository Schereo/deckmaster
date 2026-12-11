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
  disconnectCollaboratorAgent,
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
import { icon } from "./ui/icons.js";
import { enhanceModal } from "./ui/modal.js";
import { msSinceUserActivity, noteUserActivity, onUserActivityResume, watchUserActivity } from "./user-activity.js";

/** The AI agent behind a live change (server: mcp.ts `by`). */
export interface AgentRef {
  sessionId: string;
  name: string;
  color: string;
  /** Whose agent it is: an invited person's actorId, or "admin" for the owner's agents. */
  actorId?: string;
}

export interface CollabCallbacks {
  onPresence?: (users: PresenceUser[]) => void;
  onSlideUpdated?: (payload: {
    slide: SlideWithHtml;
    manifest?: DeckManifest;
    sourceSessionId?: string;
    /** "agent" when an AI agent made the change over MCP. */
    source?: "agent";
    /** Which agent, when source is "agent". */
    agent?: AgentRef;
  }) => void;
  onSlideCreated?: (payload: {
    slide: SlideWithHtml;
    manifest?: DeckManifest;
    sourceSessionId?: string;
    /** "agent" when an AI agent made the change over MCP. */
    source?: "agent";
    /** Which agent, when source is "agent". */
    agent?: AgentRef;
  }) => void;
  onSlideDeleted?: (payload: {
    slideId: string;
    manifest?: DeckManifest;
    sourceSessionId?: string;
    /** "agent" when an AI agent made the change over MCP. */
    source?: "agent";
    /** Which agent, when source is "agent". */
    agent?: AgentRef;
  }) => void;
  onSlidesReordered?: (payload: {
    slides: DeckManifest["slides"];
    manifest?: DeckManifest;
    sourceSessionId?: string;
    /** "agent" when an AI agent made the change over MCP. */
    source?: "agent";
    /** Which agent, when source is "agent". */
    agent?: AgentRef;
  }) => void;
  onDeckUpdated?: (payload: {
    manifest: DeckManifest;
    deckCss?: string;
    themeCss?: string;
    sourceSessionId?: string;
    /** "agent" when an AI agent made the change over MCP. */
    source?: "agent";
    /** Which agent, when source is "agent". */
    agent?: AgentRef;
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

/** How far this computer's clock is ahead of the server's, from the last presence update. */
let serverClockOffsetMs = 0;

function noteServerTime(iso: string | undefined): void {
  const server = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isFinite(server)) serverClockOffsetMs = Date.now() - server;
}

/** The server's time now, for "last active 3 min ago" from server timestamps. */
export function serverNow(): number {
  return Date.now() - serverClockOffsetMs;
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
  private stopResumeWatch: (() => void) | null = null;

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
      const data = parseJson<{ users?: PresenceUser[]; now?: string }>(ev as MessageEvent);
      noteServerTime(data?.now);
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
        source?: "agent";
        agent?: AgentRef;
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
        source?: "agent";
        agent?: AgentRef;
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
        source?: "agent";
        agent?: AgentRef;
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
        source?: "agent";
        agent?: AgentRef;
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
        source?: "agent";
        agent?: AgentRef;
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
    // Others see at once when this tab goes to the background, or someone comes back to it.
    watchUserActivity(window);
    this.stopResumeWatch = onUserActivityResume(() => void this.pushPresence());
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  private handleVisibilityChange = (): void => {
    // Switching back to the tab is using it, even before the first click.
    if (document.visibilityState === "visible") noteUserActivity();
    void this.pushPresence();
  };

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
        idleMs: Math.round(msSinceUserActivity()),
        hidden: document.visibilityState === "hidden",
      });
      noteServerTime(res.now);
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
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    this.stopResumeWatch?.();
    this.stopResumeWatch = null;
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

/** How a collaborator shows up in lists: name, else address, else what it is. */
function collaboratorLabel(c: { name?: string; email?: string }): string {
  return c.name || c.email || "Invite link";
}

export function isAgentPresence(user: Pick<PresenceUser, "kind">): boolean {
  return user.kind === "agent";
}

/** Avatar letters: initials for people and named agents ("Anna's agent" → "A"), "AI" otherwise. */
export function presenceInitials(user: Pick<PresenceUser, "kind" | "name" | "email" | "role">): string {
  return isAgentPresence(user) ? agentInitials(user.name) : getInitials(user.name || user.email || user.role);
}

export function agentInitials(name: string): string {
  const owner = /^(.+?)['’]s agent$/i.exec(name.trim())?.[1];
  if (owner) return getInitials(owner);
  if (!name.trim() || /^ai agent$/i.test(name.trim())) return "AI";
  return getInitials(name);
}

/** Inline style for an avatar: the person's or agent's color (agents also tint their ring). */
export function presenceAvatarStyle(user: Pick<PresenceUser, "kind" | "color">): string {
  const color = escapeHtml(user.color);
  return isAgentPresence(user) ? `background:${color};--dm-agent-color:${color}` : `background:${color}`;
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
    <div class="dm-ui-modal dm-ui-modal--md">
      <div class="dm-ui-modal-header">
        <h3 class="dm-ui-modal-title">Invite people<span>${escapeHtml(deckTitle)}</span></h3>
        <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Close" data-close>${icon("x")}</button>
      </div>
      <div class="dm-ui-modal-body">
        <form data-invite-form>
          <div class="dm-ui-field-row dm-ui-field-row--wide">
            <div class="dm-ui-field">
              <label class="dm-ui-label" for="dm-ui-invite-email">Email <span class="dm-ui-label-opt">Only to send by email</span></label>
              <input class="dm-ui-input" id="dm-ui-invite-email" name="email" type="email" placeholder="name@company.com" autocomplete="off" />
            </div>
            <div class="dm-ui-field">
              <label class="dm-ui-label" for="dm-ui-invite-role">Role</label>
              <select class="dm-ui-select" id="dm-ui-invite-role" name="role">
                <option value="editor">Editor · edit and comment</option>
                <option value="reviewer">Reviewer · view and comment</option>
              </select>
            </div>
          </div>

          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-invite-name">Name <span class="dm-ui-label-opt">Optional · greeting and list</span></label>
            <input class="dm-ui-input" id="dm-ui-invite-name" name="name" type="text" placeholder="Anna" autocomplete="off" maxlength="120" />
          </div>

          <div class="dm-ui-field">
            <label class="dm-ui-label" for="dm-ui-invite-message">Personal note <span class="dm-ui-label-opt">Optional</span></label>
            <input class="dm-ui-input" id="dm-ui-invite-message" name="message" type="text" placeholder="Could you look over slide 4 before Thursday?" />
          </div>

          <div class="dm-ui-invite-bar">
            <div class="dm-ui-invite-lang">
              <span class="dm-ui-hint">Email language</span>
              <div class="dm-ui-seg" role="group" aria-label="Email language">
                <button type="button" class="dm-ui-seg-item is-active" data-locale="en">English</button>
                <button type="button" class="dm-ui-seg-item" data-locale="de">Deutsch</button>
              </div>
            </div>
            <div class="dm-ui-invite-buttons">
              <button type="button" class="dm-ui-btn dm-ui-btn--ghost" data-toggle-preview>Preview email</button>
              <button type="button" class="dm-ui-btn" data-create-link>Create link only</button>
              <button type="submit" class="dm-ui-btn dm-ui-btn--primary" data-send-invite>Send invite</button>
            </div>
          </div>
          <p class="dm-ui-hint dm-ui-invite-status" data-mail-status>Checking email setup…</p>

          <div class="dm-ui-banner-gap" data-created-link style="display:none"></div>
          <div class="dm-ui-banner-gap" data-preview-box style="display:none"></div>
        </form>

        <div class="dm-ui-section">
          <h4 class="dm-ui-section-title">People with access</h4>
          <div data-collab-list class="dm-ui-comment-list">
            <p class="dm-ui-hint">Loading…</p>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const form = backdrop.querySelector("[data-invite-form]") as HTMLFormElement;
  const emailInput = form.querySelector("input[name='email']") as HTMLInputElement;
  const nameInput = form.querySelector("input[name='name']") as HTMLInputElement;
  const roleSelect = form.querySelector("select[name='role']") as HTMLSelectElement;
  const messageInput = form.querySelector("input[name='message']") as HTMLInputElement;
  const mailStatusEl = form.querySelector("[data-mail-status]") as HTMLElement;
  const createdLinkEl = form.querySelector("[data-created-link]") as HTMLElement;
  const previewBoxEl = form.querySelector("[data-preview-box]") as HTMLElement;
  const sendBtn = form.querySelector("[data-send-invite]") as HTMLButtonElement;
  const linkOnlyBtn = form.querySelector("[data-create-link]") as HTMLButtonElement;
  const previewBtn = form.querySelector("[data-toggle-preview]") as HTMLButtonElement;
  const listEl = backdrop.querySelector("[data-collab-list]") as HTMLElement;

  let locale: InviteLocale = "en";
  let previewOpen = false;
  let mailStatus: MailStatus = { configured: false, provider: "none", from: "" };
  let collaborators: PublicCollaborator[] = [];

  const close = () => backdrop.remove();
  enhanceModal(backdrop, close);

  const renderMailStatusLabel = () => {
    if (mailStatus.configured) {
      mailStatusEl.textContent = `Invites are emailed from ${mailStatus.from} via ${mailStatus.provider.toUpperCase()}.`;
      sendBtn.textContent = "Send invite";
      linkOnlyBtn.hidden = false;
    } else {
      // Without a mail transport both buttons would do the same thing.
      mailStatusEl.textContent =
        "Email isn’t set up on this server, so an invite gives you a personal link to share yourself.";
      sendBtn.textContent = "Create invite link";
      linkOnlyBtn.hidden = true;
    }
  };

  const refreshEmailPreview = async () => {
    if (!previewOpen) return;
    try {
      const prev = await previewInviteEmail(slug, {
        email: emailInput.value.trim() || "colleague@example.com",
        name: nameInput.value.trim() || undefined,
        role: roleSelect.value as CollaboratorRole,
        locale,
        message: messageInput.value,
      });
      previewBoxEl.style.display = "block";
      previewBoxEl.innerHTML = `
        <div class="dm-ui-mail-subject"><span>Subject</span>${escapeHtml(prev.subject)}</div>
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
      form.querySelectorAll<HTMLButtonElement>("[data-locale]").forEach((b) => {
        b.classList.toggle("is-active", b.dataset.locale === locale);
        b.setAttribute("aria-pressed", String(b.dataset.locale === locale));
      });
      renderMailStatusLabel();
      void refreshEmailPreview();
    });
  });

  roleSelect.addEventListener("change", () => void refreshEmailPreview());
  messageInput.addEventListener("input", () => {
    if (previewOpen) void refreshEmailPreview();
  });
  nameInput.addEventListener("input", () => {
    if (previewOpen) void refreshEmailPreview();
  });
  emailInput.addEventListener("input", () => emailInput.setCustomValidity(""));

  previewBtn.addEventListener("click", () => {
    previewOpen = !previewOpen;
    previewBtn.textContent = previewOpen ? "Hide preview" : "Preview email";
    previewBtn.setAttribute("aria-expanded", String(previewOpen));
    if (!previewOpen) {
      previewBoxEl.style.display = "none";
    } else {
      void refreshEmailPreview();
    }
  });

  const renderCollaborators = () => {
    if (collaborators.length === 0) {
      listEl.innerHTML = `<p class="dm-ui-hint">No collaborators yet.</p>`;
      return;
    }

    listEl.innerHTML = "";
    for (const c of collaborators) {
      // Their own agent shares their id but does not make them online.
      const online = presenceUsers.find((p) => p.actorId === c.id && !isAgentPresence(p));
      const agentAt = presenceUsers.find((p) => p.actorId === c.id && isAgentPresence(p));
      const agentState = agentAt
        ? `<span class="dm-ui-collab-agent is-working">Agent working${agentAt.activity ? `: ${escapeHtml(agentAt.activity)}` : ""}</span>`
        : c.agentTokenCreatedAt
          ? `<span class="dm-ui-collab-agent">Agent connected ${escapeHtml(formatRelativeTime(c.agentTokenCreatedAt))}</span>`
          : "";
      const slideNum = online?.slideId ? slideIndexById.get(online.slideId) : undefined;
      const row = document.createElement("div");
      row.className = "dm-ui-collab-row";
      row.innerHTML = `
        <span class="dm-ui-avatar" style="background:${escapeHtml(c.color)}">${escapeHtml(getInitials(collaboratorLabel(c)))}</span>
        <div class="dm-ui-collab-who">
          <div class="dm-ui-collab-name">
            ${escapeHtml(collaboratorLabel(c))}${c.name && c.email ? `<span>${escapeHtml(c.email)}</span>` : ""}
          </div>
          <div class="dm-ui-collab-state${online ? " is-online" : ""}">
            ${
              online
                ? `Online${slideNum ? ` on slide ${slideNum}` : ""}${online.mode === "editing" ? ", editing" : ""}`
                : c.acceptedAt
                  ? `Joined ${escapeHtml(formatRelativeTime(c.acceptedAt))}`
                  : `Invite pending · ${c.email && mailStatus.configured ? "sent" : "created"} ${escapeHtml(formatRelativeTime(c.createdAt))}`
            }${agentState}
          </div>
        </div>
        <div class="dm-ui-collab-actions">
          <select class="dm-ui-select" aria-label="Role for ${escapeHtml(collaboratorLabel(c))}" data-role-select="${escapeHtml(c.id)}">
            <option value="editor" ${c.role === "editor" ? "selected" : ""}>Editor</option>
            <option value="reviewer" ${c.role === "reviewer" ? "selected" : ""}>Reviewer</option>
          </select>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-resend="${escapeHtml(c.id)}" title="Creates a fresh personal link and emails it if email is set up">New link</button>
          ${
            c.agentTokenCreatedAt
              ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-disconnect-agent="${escapeHtml(c.id)}" title="Their AI agent loses access; they keep theirs">Disconnect agent</button>`
              : ""
          }
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost dm-ui-btn--danger" data-revoke="${escapeHtml(c.id)}">Remove</button>
        </div>
      `;

      const rSel = row.querySelector(`[data-role-select='${c.id}']`) as HTMLSelectElement;
      rSel.addEventListener("change", async () => {
        try {
          await updateCollaboratorRole(slug, c.id, rSel.value as CollaboratorRole);
          c.role = rSel.value as CollaboratorRole;
          onNotify(`${collaboratorLabel(c)} is now ${c.role === "editor" ? "an editor" : "a reviewer"}`, "success");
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

      row.querySelector(`[data-disconnect-agent='${c.id}']`)?.addEventListener("click", async () => {
        try {
          await disconnectCollaboratorAgent(slug, c.id);
          c.agentTokenCreatedAt = undefined;
          renderCollaborators();
          onNotify(`Disconnected ${collaboratorLabel(c)}’s agent`, "info");
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Failed to disconnect the agent", "error");
        }
      });

      row.querySelector(`[data-revoke='${c.id}']`)?.addEventListener("click", async () => {
        try {
          await revokeCollaborator(slug, c.id);
          collaborators = collaborators.filter((x) => x.id !== c.id);
          renderCollaborators();
          onNotify(`Removed access for ${collaboratorLabel(c)}`, "info");
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Failed to remove access", "error");
        }
      });

      listEl.appendChild(row);
    }
  };

  const showInviteResultBanner = (inviteUrl: string, emailSent: boolean, mailError?: string) => {
    createdLinkEl.style.display = "block";
    createdLinkEl.innerHTML = `
      <div class="${mailError ? "dm-ui-warn-banner" : "dm-ui-info-banner"}">
        <div class="dm-ui-banner-title">
          ${
            emailSent
              ? "Invite sent. This is their personal link:"
              : mailError
                ? `The email couldn’t be sent (${escapeHtml(mailError)}). Share this link instead:`
                : "Personal link created. Share it directly:"
          }
        </div>
        <div class="dm-ui-inline-field">
          <input class="dm-ui-input dm-ui-mono" type="text" aria-label="Invite link" readonly value="${escapeHtml(inviteUrl)}" data-invite-url-out />
          <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-copy-invite-url>${icon("copy", 14)}Copy</button>
        </div>
      </div>
    `;
    const copyBtn = createdLinkEl.querySelector("[data-copy-invite-url]") as HTMLButtonElement;
    copyBtn.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(inviteUrl);
        onNotify("Invite link copied", "success");
      } catch {
        const inp = createdLinkEl.querySelector("[data-invite-url-out]") as HTMLInputElement;
        inp.select();
        document.execCommand("copy");
        onNotify("Invite link copied", "success");
      }
    });
  };

  const submitInvite = async (sendEmail: boolean) => {
    // An address is needed only when the invite goes out by email.
    const needsEmail = sendEmail && mailStatus.configured;
    emailInput.setCustomValidity(needsEmail && !emailInput.value.trim() ? "Enter an email address, or create a link only." : "");
    if (!emailInput.reportValidity()) return;
    sendBtn.disabled = true;
    linkOnlyBtn.disabled = true;
    try {
      const res = await inviteCollaborator(slug, {
        email: emailInput.value.trim(),
        name: nameInput.value.trim() || undefined,
        role: roleSelect.value as CollaboratorRole,
        locale,
        message: messageInput.value,
        sendEmail,
      });
      showInviteResultBanner(res.inviteUrl, res.emailSent, res.mailError);
      onNotify(
        res.emailSent
          ? `Invite sent to ${res.collaborator.email}`
          : `Invite link created${res.collaborator.email || res.collaborator.name ? ` for ${collaboratorLabel(res.collaborator)}` : ""}`,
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
  emailInput.focus();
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
    <div class="dm-ui-modal dm-ui-modal--sm">
      <div class="dm-ui-modal-header">
        <h3 class="dm-ui-modal-title">Invitation</h3>
      </div>
      <div class="dm-ui-modal-body" data-body>
        <p class="dm-ui-hint">Checking your invitation…</p>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);
  // The invitation has to be answered, so nothing dismisses this dialog.
  enhanceModal(backdrop, () => {}, { dismissOnBackdrop: false });

  try {
    const info = await previewInviteToken(slug, token);
    // This dialog speaks the language the invitation was sent in.
    const isDe = info.locale === "de";
    const isEditor = info.role === "editor";
    const bodyEl = backdrop.querySelector("[data-body]") as HTMLElement;
    const titleEl = backdrop.querySelector(".dm-ui-modal-title") as HTMLElement;
    titleEl.textContent = isDe ? "Einladung" : "Invitation";

    bodyEl.innerHTML = `
      <p class="dm-ui-modal-text">
        ${
          isDe
            ? `<b>${escapeHtml(info.invitedBy)}</b> hat dich als ${
                isEditor ? "<b>Editor</b> eingeladen. Du kannst Folien bearbeiten und kommentieren." : "<b>Reviewer</b> eingeladen. Du kannst Folien ansehen und kommentieren."
              }`
            : `<b>${escapeHtml(info.invitedBy)}</b> invited you as ${
                isEditor ? "an <b>editor</b>. You can edit slides and comment." : "a <b>reviewer</b>. You can view slides and comment."
              }`
        }
      </p>
      <div class="dm-ui-invite-deck">
        <div class="dm-ui-invite-deck-title">${escapeHtml(info.deckTitle)}</div>
        <div class="dm-ui-hint">${info.slideCount} ${isDe ? "Folien" : "slides"}${info.email ? ` · ${escapeHtml(info.email)}` : ""}</div>
      </div>
      <form data-accept-form>
        <div class="dm-ui-field">
          <label class="dm-ui-label" for="dm-ui-accept-name">${isDe ? "Dein Anzeigename" : "Your display name"}</label>
          <input class="dm-ui-input" id="dm-ui-accept-name" name="name" type="text" value="${escapeHtml(info.name)}" required maxlength="120" />
        </div>
        <button type="submit" class="dm-ui-btn dm-ui-btn--primary dm-ui-btn--block dm-ui-banner-gap" data-accept-btn>
          ${
            isDe
              ? isEditor
                ? "Annehmen und Editor öffnen"
                : "Annehmen und Präsentation öffnen"
              : isEditor
                ? "Accept and open the editor"
                : "Accept and open the deck"
          }
        </button>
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
      <div class="dm-ui-error-banner">${escapeHtml(
        err instanceof Error ? err.message : "Invite link is invalid or expired.",
      )}</div>
      <button type="button" class="dm-ui-btn dm-ui-btn--block dm-ui-banner-gap" data-dismiss>Continue without the invite</button>
    `;
    const dismissBtn = bodyEl.querySelector("[data-dismiss]") as HTMLButtonElement;
    dismissBtn.focus();
    return await new Promise<{ accepted: boolean }>((resolve) => {
      dismissBtn.addEventListener("click", () => {
        backdrop.remove();
        resolve({ accepted: false });
      });
    });
  }
}
