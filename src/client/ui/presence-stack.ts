import type { PresenceUser } from "../../shared/schema.js";
import { formatAgo, groupPresence, type PresencePerson, type PresenceStatus } from "../../shared/presence.js";
import { escapeHtml } from "../../shared/utils.js";
import { isAgentPresence, presenceAvatarStyle, presenceInitials, serverNow } from "../collab.js";

export interface PresenceStackOptions {
  /** Read on every render. */
  users(): PresenceUser[];
  /** This tab's presence session; the viewer's own tabs are left out. */
  selfSessionId(): string | null | undefined;
  /** Avatars shown before "+N". */
  max: number;
  /** Number and title of a slide, or null when it is not in the deck. */
  slideInfo(slideId: string): { number: number; title: string } | null;
  /** When set, the card offers "Go there" for a slide other than `currentSlideId`. */
  goToSlide?(slideId: string): void;
  currentSlideId?(): string | null;
}

const MORE_KEY = "__more";
const OPEN_DELAY_MS = 120;
const CLOSE_DELAY_MS = 220;
/** Statuses age without any event ("active" turns "idle"), so the stack re-renders on its own. */
const REFRESH_MS = 20_000;

const STATUS_LABEL: Record<PresenceStatus, string> = {
  working: "Working",
  active: "Active now",
  online: "Tab open",
  idle: "Idle",
  away: "Tab in background",
};

const ROLE_LABEL: Record<PresenceUser["role"], string> = {
  admin: "Owner",
  editor: "Editor",
  reviewer: "Reviewer",
};

/**
 * The avatars of everyone else on a deck. Hover, focus or tap one for a card:
 * who it is, whether they are at work right now or only have the tab open,
 * when they last did something, and where they are in the deck.
 */
export class PresenceStack {
  private people: PresencePerson[] = [];
  private lastHtml = "";
  private card: HTMLElement | null = null;
  private cardKey: string | null = null;
  private cardHtml = "";
  private openTimer: number | null = null;
  private closeTimer: number | null = null;
  private readonly refreshTimer: number;

  constructor(
    private readonly el: HTMLElement,
    private readonly opts: PresenceStackOptions,
  ) {
    el.addEventListener("pointerover", this.onPointerOver);
    el.addEventListener("pointerout", this.onPointerOut);
    el.addEventListener("click", this.onClick);
    el.addEventListener("focusin", this.onFocusIn);
    el.addEventListener("focusout", this.onFocusOut);
    this.refreshTimer = window.setInterval(() => this.render(), REFRESH_MS);
  }

  /** Number of people (and agents) shown. */
  get count(): number {
    return this.people.length;
  }

  render(): void {
    const now = serverNow();
    this.people = groupPresence(this.opts.users(), { selfSessionId: this.opts.selfSessionId(), nowMs: now });
    const shown = this.people.slice(0, this.opts.max);
    const extra = this.people.length - shown.length;
    const html =
      shown.map((person, i) => this.avatarHtml(person, now, shown.length - i)).join("") +
      (extra > 0
        ? `<button type="button" class="dm-ui-avatar dm-ui-avatar--sm dm-ui-avatar--more dm-ui-presence-avatar" data-presence-key="${MORE_KEY}" aria-haspopup="dialog" aria-label="${extra} more">+${extra}</button>`
        : "");
    if (html !== this.lastHtml) {
      // Rewritten only when something shows differently, and focus stays on the same person.
      const focusedKey = (document.activeElement as HTMLElement | null)?.closest?.<HTMLElement>("[data-presence-key]");
      const keepFocus = focusedKey && this.el.contains(focusedKey) ? focusedKey.dataset.presenceKey : null;
      this.el.innerHTML = html;
      this.lastHtml = html;
      if (keepFocus) this.avatarEl(keepFocus)?.focus();
    }
    if (this.cardKey) {
      if (this.cardKey === MORE_KEY ? extra > 0 : this.people.some((p) => p.key === this.cardKey)) {
        this.renderCard();
      } else {
        this.closeCard();
      }
    }
  }

  destroy(): void {
    window.clearInterval(this.refreshTimer);
    this.clearTimers();
    this.closeCard();
    this.el.removeEventListener("pointerover", this.onPointerOver);
    this.el.removeEventListener("pointerout", this.onPointerOut);
    this.el.removeEventListener("click", this.onClick);
    this.el.removeEventListener("focusin", this.onFocusIn);
    this.el.removeEventListener("focusout", this.onFocusOut);
  }

  /** `layer`: earlier avatars sit on top in the overlapping stack, so every status dot stays visible. */
  private avatarHtml(person: PresencePerson, now: number, layer: number): string {
    const u = person.user;
    const agent = isAgentPresence(u);
    const label = `${u.name}: ${statusSummary(person, now)}`;
    return `<button type="button" class="dm-ui-avatar dm-ui-avatar--sm dm-ui-presence-avatar is-${person.status}${
      agent ? " dm-ui-avatar--agent" : ""
    }" style="${presenceAvatarStyle(u)};z-index:${layer}" data-presence-key="${escapeHtml(person.key)}" aria-haspopup="dialog" aria-label="${escapeHtml(
      label,
    )}">${escapeHtml(presenceInitials(u))}${
      agent ? "" : `<span class="dm-ui-presence-dot" data-status="${person.status}"></span>`
    }</button>`;
  }

  private avatarEl(key: string): HTMLElement | null {
    return this.el.querySelector<HTMLElement>(`[data-presence-key="${CSS.escape(key)}"]`);
  }

  // --- Card ---

  private openCard(key: string): void {
    this.clearTimers();
    if (this.cardKey === key && this.card) return;
    this.closeCard();
    const card = document.createElement("div");
    card.className = "dm-ui-popover dm-ui-presence-card";
    card.setAttribute("role", "dialog");
    card.addEventListener("pointerenter", () => this.clearTimers());
    card.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") this.scheduleClose();
    });
    card.addEventListener("focusout", this.onFocusOut);
    card.addEventListener("click", (e) => {
      const go = (e.target as HTMLElement).closest<HTMLElement>("[data-presence-go]");
      if (go?.dataset.presenceGo) {
        this.opts.goToSlide?.(go.dataset.presenceGo);
        this.closeCard();
      }
    });
    document.body.appendChild(card);
    this.card = card;
    this.cardKey = key;
    this.cardHtml = "";
    this.renderCard();
    this.avatarEl(key)?.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", this.onDocPointerDown, true);
    document.addEventListener("keydown", this.onDocKeyDown, true);
  }

  private closeCard(): void {
    if (this.cardKey) this.avatarEl(this.cardKey)?.removeAttribute("aria-expanded");
    this.card?.remove();
    this.card = null;
    this.cardKey = null;
    document.removeEventListener("pointerdown", this.onDocPointerDown, true);
    document.removeEventListener("keydown", this.onDocKeyDown, true);
  }

  private renderCard(): void {
    const card = this.card;
    const key = this.cardKey;
    if (!card || !key) return;
    const now = serverNow();
    let html: string;
    if (key === MORE_KEY) {
      html = this.moreCardHtml(this.people.slice(this.opts.max), now);
      card.setAttribute("aria-label", "More people on this deck");
    } else {
      const person = this.people.find((p) => p.key === key);
      if (!person) return;
      html = this.personCardHtml(person, now);
      card.setAttribute("aria-label", person.user.name);
    }
    if (html !== this.cardHtml) {
      card.innerHTML = html;
      this.cardHtml = html;
    }
    this.positionCard();
  }

  private personCardHtml(person: PresencePerson, now: number): string {
    const u = person.user;
    const agent = isAgentPresence(u);
    const role = agent ? ["AI agent", u.client].filter(Boolean).join(" · ") : ROLE_LABEL[u.role];
    const lines: string[] = [];
    const ago = person.lastActiveMs !== null ? formatAgo(now - person.lastActiveMs) : null;
    if (agent) {
      if (u.activity) lines.push(escapeHtml(u.activity));
      if (ago) lines.push(`Last action ${ago}`);
    } else if ((person.status === "idle" || person.status === "away") && ago) {
      lines.push(`Last active ${ago}`);
    }

    let where = "";
    const slide = u.slideId ? this.opts.slideInfo(u.slideId) : null;
    if (u.slideId && slide) {
      const verb = agent ? "On" : u.mode === "editing" ? "Editing" : "Viewing";
      const canGo = this.opts.goToSlide && this.opts.currentSlideId?.() !== u.slideId;
      where = `<div class="dm-ui-presence-card-where">
        <span class="dm-ui-presence-card-slide">${verb} slide ${slide.number}<span> · ${escapeHtml(slide.title)}</span></span>
        ${
          canGo
            ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-presence-go="${escapeHtml(u.slideId)}">Go there</button>`
            : ""
        }
      </div>`;
    }
    const tabs = person.sessions.length > 1 ? `<div class="dm-ui-presence-card-meta">Open in ${person.sessions.length} tabs</div>` : "";

    return `
      <div class="dm-ui-presence-card-head">
        <span class="dm-ui-avatar dm-ui-presence-card-avatar${agent ? " dm-ui-avatar--agent" : ""}" style="${presenceAvatarStyle(u)}">${escapeHtml(
          presenceInitials(u),
        )}</span>
        <div class="dm-ui-presence-card-who">
          <div class="dm-ui-presence-card-name">${escapeHtml(u.name)}</div>
          <div class="dm-ui-presence-card-role">${escapeHtml(role)}</div>
        </div>
      </div>
      <div class="dm-ui-presence-card-status is-${person.status}">
        <span class="dm-ui-presence-dot" data-status="${person.status}"></span>
        <span>${STATUS_LABEL[person.status]}</span>
      </div>
      ${lines.map((line) => `<div class="dm-ui-presence-card-meta">${line}</div>`).join("")}
      ${where}
      ${tabs}`;
  }

  private moreCardHtml(people: PresencePerson[], now: number): string {
    return `<div class="dm-ui-presence-card-list">${people
      .map((person) => {
        const u = person.user;
        return `<div class="dm-ui-presence-card-row">
          <span class="dm-ui-avatar dm-ui-avatar--xs${isAgentPresence(u) ? " dm-ui-avatar--agent" : ""}" style="${presenceAvatarStyle(u)}">${escapeHtml(
            presenceInitials(u),
          )}</span>
          <span class="dm-ui-presence-card-row-name">${escapeHtml(u.name)}</span>
          <span class="dm-ui-presence-card-row-status"><span class="dm-ui-presence-dot" data-status="${person.status}"></span>${escapeHtml(
            statusSummary(person, now),
          )}</span>
        </div>`;
      })
      .join("")}</div>`;
  }

  /** Below the avatar, or above it when there is no room (the presentation bar sits at the bottom). */
  private positionCard(): void {
    const card = this.card;
    const anchor = this.cardKey ? this.avatarEl(this.cardKey) : null;
    if (!card || !anchor) return;
    const rect = anchor.getBoundingClientRect();
    // offsetWidth/Height ignore the entry animation's scale, unlike the bounding rect.
    const w = card.offsetWidth;
    const h = card.offsetHeight;
    const left = Math.max(12, Math.min(window.innerWidth - w - 12, rect.left + rect.width / 2 - w / 2));
    const below = rect.bottom + 8;
    const top = below + h <= window.innerHeight - 12 ? below : Math.max(12, rect.top - h - 8);
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;
  }

  // --- Events ---

  private onPointerOver = (e: PointerEvent): void => {
    if (e.pointerType !== "mouse") return; // Touch opens on tap (click).
    const avatar = (e.target as HTMLElement).closest<HTMLElement>("[data-presence-key]");
    const key = avatar?.dataset.presenceKey;
    if (!key) return;
    this.clearTimers();
    if (this.card) {
      this.openCard(key); // Moving along the stack switches cards at once.
      return;
    }
    this.openTimer = window.setTimeout(() => this.openCard(key), OPEN_DELAY_MS);
  };

  private onPointerOut = (e: PointerEvent): void => {
    if (e.pointerType !== "mouse") return;
    const to = e.relatedTarget as Node | null;
    if (to && (this.el.contains(to) || this.card?.contains(to))) return;
    this.scheduleClose();
  };

  private onClick = (e: MouseEvent): void => {
    const key = (e.target as HTMLElement).closest<HTMLElement>("[data-presence-key]")?.dataset.presenceKey;
    if (!key) return;
    e.stopPropagation();
    if (this.cardKey === key && this.card && (e as PointerEvent).pointerType !== "mouse") this.closeCard();
    else this.openCard(key);
  };

  private onFocusIn = (e: FocusEvent): void => {
    const key = (e.target as HTMLElement).closest<HTMLElement>("[data-presence-key]")?.dataset.presenceKey;
    if (key && (e.target as HTMLElement).matches(":focus-visible")) this.openCard(key);
  };

  private onFocusOut = (e: FocusEvent): void => {
    const to = e.relatedTarget as Node | null;
    if (!to) return; // Focus left the window, or went nowhere; the pointer handlers decide.
    if (this.el.contains(to) || this.card?.contains(to)) return;
    this.closeCard();
  };

  private onDocPointerDown = (e: PointerEvent): void => {
    const target = e.target as Node;
    if (this.el.contains(target) || this.card?.contains(target)) return;
    this.closeCard();
  };

  private onDocKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !this.cardKey) return;
    e.preventDefault();
    e.stopPropagation();
    const avatar = this.avatarEl(this.cardKey);
    this.closeCard();
    avatar?.focus({ preventScroll: true });
  };

  private scheduleClose(): void {
    this.clearTimers();
    this.closeTimer = window.setTimeout(() => this.closeCard(), CLOSE_DELAY_MS);
  }

  private clearTimers(): void {
    if (this.openTimer !== null) window.clearTimeout(this.openTimer);
    if (this.closeTimer !== null) window.clearTimeout(this.closeTimer);
    this.openTimer = null;
    this.closeTimer = null;
  }
}

/** One short line: "Active now", "Idle · 12 min ago", "Tab in background · 1 h ago". */
function statusSummary(person: PresencePerson, now: number): string {
  const label = STATUS_LABEL[person.status];
  if (person.status === "working") return person.user.activity || label;
  if ((person.status === "idle" || person.status === "away") && person.lastActiveMs !== null) {
    return `${label} · ${formatAgo(now - person.lastActiveMs)}`;
  }
  return label;
}
