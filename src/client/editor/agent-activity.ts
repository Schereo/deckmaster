import type { PresenceUser, SlideWithHtml } from "../../shared/schema.js";
import { escapeHtml } from "../../shared/utils.js";
import { type AgentRef, agentInitials, isAgentPresence } from "../collab.js";
import type { SlideFrame } from "../slide-frame.js";
import { icon } from "../ui/icons.js";
import {
  describeDiff,
  diffSlideHtml,
  diffWords,
  elementAtPath,
  emptyDiff,
  type SlideDiff,
} from "./remote-changes.js";

/**
 * Makes the work of AI agents on a deck easy to follow in the editor:
 * - a bar above the canvas with what each agent does now and where, each in
 *   its own color and name (several people can bring their own agent),
 * - "Follow agent": visits the slides your agent changes one after another,
 *   with time to look at each, instead of jumping through a burst of edits.
 *   Only your own agents, unless you pick another one in the bar, and only
 *   while the tab is in front: nobody gets pulled away by someone else's agent,
 * - on the canvas, outlines of added and edited elements, and above edited
 *   text what it said before,
 * - a list of all its changes in this session with word-level before/after,
 * - a dot in the slide list on slides with changes you have not seen yet.
 */

/** How long outlines and before-labels stay on the canvas. */
export const REMOTE_HIGHLIGHT_MS = 12_000;
/** Time on each slide while following the agent through several changes. */
const FOLLOW_DWELL_MS = 3_200;
const MAX_JOURNAL = 100;
const FOLLOW_AGENT_KEY = "decktron.followAgent";
/** Agents shown as their own row in the bar; more are counted. */
const MAX_AGENT_ROWS = 3;
/** For live events from servers that do not say which agent it was. */
const UNKNOWN_AGENT: AgentRef = Object.freeze({ sessionId: "mcp-agent", name: "AI Agent", color: "#8b5cf6" });
/** Outline and label color for changes by people. */
const PERSON_COLOR = "#d97706";

export interface AgentActivityHost {
  slides(): SlideWithHtml[];
  activeSlideId(): string | null;
  /** Shows a slide on the canvas (saves pending edits first). */
  goToSlide(slideId: string): Promise<void>;
  /** False while the person types, has unsaved edits or resolves a conflict. */
  canAutoNavigate(): boolean;
  /** Who has this editor open, to tell their own agents from other people's. */
  selfActorId(): string | null;
  canvasFrame(): SlideFrame | null;
  /** Element over the canvas, sized like it, that holds the before-labels. */
  canvasOverlayHost(): HTMLElement;
  thumbItem(slideId: string): HTMLElement | undefined;
}

interface JournalEntry {
  id: number;
  slideId: string;
  at: number;
  created: boolean;
  titleBefore?: string;
  titleAfter?: string;
  beforeHtml: string;
  diff: SlideDiff;
  agent: AgentRef;
}

interface Unseen {
  /** Markup and title when the first change you have not seen arrived. */
  baseHtml: string;
  baseTitle: string;
  created: boolean;
  /** The agent of the latest of these changes. */
  agent: AgentRef;
}

function readFollowAgent(): boolean {
  try {
    return window.localStorage.getItem(FOLLOW_AGENT_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeFollowAgent(on: boolean): void {
  try {
    window.localStorage.setItem(FOLLOW_AGENT_KEY, on ? "1" : "0");
  } catch {
    // Not remembered in private windows; the toggle still works for this tab.
  }
}

function wordDiffHtml(before: string, after: string): string {
  return diffWords(before, after)
    .map((p) =>
      p.type === "same"
        ? escapeHtml(p.text)
        : `<${p.type} class="dm-ui-diff-${p.type}">${escapeHtml(p.text)}</${p.type}>`,
    )
    .join("");
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

export class AgentActivity {
  private readonly host: AgentActivityHost;
  private readonly barEl: HTMLElement;
  private follow = readFollowAgent();
  /** Agents working on the deck right now. */
  private agents: PresenceUser[] = [];
  /** Every agent seen in this session, for names and colors after it went quiet. */
  private known = new Map<string, AgentRef>();
  /** Whose each agent is (session id → actorId). */
  private owners = new Map<string, string>();
  private lastSlideByAgent = new Map<string, string>();
  /** Follow just this agent (session id), yours or someone else's; null follows your own. */
  private followOnly: string | null = null;
  private journal: JournalEntry[] = [];
  private nextId = 1;
  private unseen = new Map<string, Unseen>();
  private queue: string[] = [];
  private touring = false;
  private panelOpen = false;
  private labelsEl: HTMLElement | null = null;
  /** `agent` null: a change by a person. */
  private highlight: { slideId: string; diff: SlideDiff; agent: AgentRef | null } | null = null;
  private highlightTimer: number | null = null;
  private destroyed = false;

  private readonly followEl: HTMLButtonElement;

  /**
   * `followEl`: the always visible "Follow agent" switch in the top bar, so it
   * can be found and set before an agent starts.
   */
  constructor(host: AgentActivityHost, barEl: HTMLElement, followEl: HTMLButtonElement) {
    this.host = host;
    this.barEl = barEl;
    this.followEl = followEl;
    barEl.addEventListener("click", this.handleBarClick);
    followEl.addEventListener("click", this.toggleFollow);
    this.renderFollow();
    document.addEventListener("pointerdown", this.handleOutside, true);
    document.addEventListener("keydown", this.handleKey, true);
  }

  destroy(): void {
    this.destroyed = true;
    this.queue = [];
    this.clearHighlight();
    this.barEl.removeEventListener("click", this.handleBarClick);
    this.followEl.removeEventListener("click", this.toggleFollow);
    document.removeEventListener("pointerdown", this.handleOutside, true);
    document.removeEventListener("keydown", this.handleKey, true);
  }

  // ---------- Inputs from the editor ----------

  setPresence(others: PresenceUser[]): void {
    this.agents = others.filter(isAgentPresence);
    const present = new Set<string>();
    for (const agent of this.agents) {
      present.add(agent.sessionId);
      this.remember({ sessionId: agent.sessionId, name: agent.name, color: agent.color, actorId: agent.actorId });
      const slideId = agent.slideId ?? null;
      if (slideId && slideId !== this.lastSlideByAgent.get(agent.sessionId)) {
        this.lastSlideByAgent.set(agent.sessionId, slideId);
        // Where an agent reads or edits is where to look next. During a tour
        // through its changes the unseen ones lead; late presence updates
        // would only send the canvas back and forth.
        if (!this.touring && this.queue.length === 0) this.enqueue(slideId, agent.sessionId);
      }
    }
    for (const id of [...this.lastSlideByAgent.keys()]) {
      if (!present.has(id)) this.lastSlideByAgent.delete(id);
    }
    this.render();
  }

  /**
   * A slide changed remotely and the editor already holds the new version.
   * `shown`: it is the slide on the canvas and was redrawn with the change.
   */
  slideChanged(params: {
    before: { html: string; title: string };
    after: SlideWithHtml;
    byAgent: boolean;
    /** Which agent, when the server says so. */
    agent?: AgentRef;
    shown: boolean;
  }): void {
    const { before, after, byAgent, shown } = params;
    const agent = byAgent ? this.remember(params.agent ?? UNKNOWN_AGENT) : null;
    const diff = diffSlideHtml(before.html, after.html);
    const titleChanged = before.title !== after.title;
    if (agent) {
      this.record({
        slideId: after.id,
        created: false,
        beforeHtml: before.html,
        diff,
        agent,
        ...(titleChanged ? { titleBefore: before.title, titleAfter: after.title } : {}),
      });
    }
    if (shown) {
      // Edits you have not seen yet on this slide are shown together with this one.
      const pending = this.unseen.get(after.id);
      this.unseen.delete(after.id);
      this.showHighlight(
        after.id,
        pending ? diffSlideHtml(pending.baseHtml, after.html) : diff,
        agent ?? pending?.agent ?? null,
      );
    } else if (agent) {
      const pending = this.unseen.get(after.id);
      if (pending) pending.agent = agent;
      else this.unseen.set(after.id, { baseHtml: before.html, baseTitle: before.title, created: false, agent });
      this.enqueue(after.id, agent.sessionId);
    }
    this.flashThumb(after.id);
    this.decorateThumbs();
    this.render();
  }

  slideCreated(slide: SlideWithHtml, byAgent: boolean, by?: AgentRef): void {
    this.flashThumb(slide.id);
    if (!byAgent) return;
    const agent = this.remember(by ?? UNKNOWN_AGENT);
    this.record({ slideId: slide.id, created: true, beforeHtml: "", diff: { ...emptyDiff(), rewritten: true }, agent });
    if (this.host.activeSlideId() === slide.id) {
      this.showHighlight(slide.id, { ...emptyDiff(), rewritten: true }, agent);
    } else {
      this.unseen.set(slide.id, { baseHtml: "", baseTitle: slide.title, created: true, agent });
      this.enqueue(slide.id, agent.sessionId);
    }
    this.decorateThumbs();
    this.render();
  }

  /** The editor switched the canvas to this slide. */
  slideShown(slideId: string): void {
    const current = this.highlight;
    this.clearHighlight();
    const pending = this.unseen.get(slideId);
    if (!pending && current?.slideId === slideId) {
      // Back on a slide whose changes were still on show: the redraw dropped
      // the outlines, so they go back on.
      this.showHighlight(slideId, current.diff, current.agent);
      this.render();
      return;
    }
    if (pending) {
      this.unseen.delete(slideId);
      const slide = this.host.slides().find((s) => s.id === slideId);
      if (slide) {
        this.showHighlight(
          slideId,
          pending.created ? { ...emptyDiff(), rewritten: true } : diffSlideHtml(pending.baseHtml, slide.html),
          pending.agent,
        );
      }
      this.decorateThumbs();
    }
    this.render();
  }

  /** Puts the unseen-changes dots back after the slide list was redrawn. */
  decorateThumbs(): void {
    for (const slide of this.host.slides()) {
      const item = this.host.thumbItem(slide.id);
      if (!item) continue;
      item.toggleAttribute("data-agent-unseen", this.unseen.has(slide.id));
    }
  }

  /** The canvas moved or was resized: labels follow their elements. */
  layout(): void {
    this.placeLabels();
  }

  // ---------- Journal ----------

  /** Keeps the latest name and color of an agent; returns the stored one. */
  private remember(agent: AgentRef): AgentRef {
    const ref = { sessionId: agent.sessionId, name: agent.name || UNKNOWN_AGENT.name, color: agent.color || UNKNOWN_AGENT.color };
    this.known.set(ref.sessionId, ref);
    if (agent.actorId) this.owners.set(ref.sessionId, agent.actorId);
    return ref;
  }

  /** An agent of the person with this editor open. */
  private isOwn(agentId: string): boolean {
    const owner = this.owners.get(agentId);
    const self = this.host.selfActorId();
    return owner !== undefined && self !== null && owner === self;
  }

  /** Several agents seen in this session: then names go on labels and list entries. */
  private get severalAgents(): boolean {
    return this.known.size > 1;
  }

  private record(entry: Omit<JournalEntry, "id" | "at">): void {
    this.journal.unshift({ ...entry, id: this.nextId++, at: Date.now() });
    if (this.journal.length > MAX_JOURNAL) this.journal.length = MAX_JOURNAL;
  }

  // ---------- Following ----------

  /** The agents "Follow agent" shows: the one picked in the bar, else your own. */
  private followed(agentId: string): boolean {
    return this.followOnly !== null ? this.followOnly === agentId : this.isOwn(agentId);
  }

  private follows(agentId: string): boolean {
    return this.follow && this.followed(agentId);
  }

  private enqueue(slideId: string, agentId: string): void {
    if (!this.follows(agentId)) return;
    if (!this.queue.includes(slideId)) this.queue.push(slideId);
    void this.tour();
  }

  /** Visits queued slides one by one, with time to look at each. */
  private async tour(): Promise<void> {
    if (this.touring) return;
    this.touring = true;
    try {
      while (this.queue.length && !this.destroyed && this.follow) {
        const slideId = this.queue.shift()!;
        if (!this.host.slides().some((s) => s.id === slideId)) continue;
        // Not while you work on a slide, and not in a background tab: nobody
        // would see the tour there, and the others on the deck would see you
        // wander along with the agent. The dots in the slide list keep the rest.
        if (!this.host.canAutoNavigate() || document.visibilityState === "hidden") {
          this.queue = [];
          break;
        }
        if (this.host.activeSlideId() !== slideId) {
          await this.host.goToSlide(slideId);
          // Always a pause after a jump, also when nothing else is queued yet:
          // the next change waits instead of pulling the canvas away at once.
          await sleep(FOLLOW_DWELL_MS);
        }
      }
    } finally {
      this.touring = false;
      this.render();
    }
  }

  // ---------- Canvas highlights ----------

  private showHighlight(slideId: string, diff: SlideDiff, agent: AgentRef | null): void {
    this.clearHighlight();
    const root = this.host.canvasFrame()?.root;
    if (!root || this.host.activeSlideId() !== slideId) return;
    if (diff.rewritten) {
      root.setAttribute("data-dm-remote", "slide");
    } else {
      for (const change of diff.changes) {
        elementAtPath(root, change.path)?.setAttribute("data-dm-remote", change.kind);
      }
    }
    if (agent) {
      root.setAttribute("data-dm-remote-agent", "");
      // On the frame's <html>, never in the slide markup that gets saved.
      root.ownerDocument.documentElement.style.setProperty("--dm-agent-color", agent.color);
    }
    this.highlight = { slideId, diff, agent };
    this.placeLabels();
    this.highlightTimer = window.setTimeout(() => this.clearHighlight(), REMOTE_HIGHLIGHT_MS);
  }

  private clearHighlight(): void {
    if (this.highlightTimer !== null) {
      window.clearTimeout(this.highlightTimer);
      this.highlightTimer = null;
    }
    this.highlight = null;
    this.labelsEl?.remove();
    this.labelsEl = null;
    const root = this.host.canvasFrame()?.root;
    if (!root) return;
    root.removeAttribute("data-dm-remote-agent");
    root.ownerDocument.documentElement.style.removeProperty("--dm-agent-color");
    root.removeAttribute("data-dm-remote");
    root.querySelectorAll("[data-dm-remote]").forEach((el) => el.removeAttribute("data-dm-remote"));
  }

  /** Small labels over the canvas: what edited text said before, or that an element is new. */
  private placeLabels(): void {
    this.labelsEl?.remove();
    this.labelsEl = null;
    const frame = this.host.canvasFrame();
    const root = frame?.root;
    if (!this.highlight || !frame || !root || this.highlight.diff.rewritten) return;
    const overlayHost = this.host.canvasOverlayHost();
    const hostRect = overlayHost.getBoundingClientRect();
    const layer = document.createElement("div");
    layer.className = "dm-ui-remote-labels";
    const agent = this.highlight.agent;
    layer.style.setProperty("--dm-agent-color", agent?.color ?? PERSON_COLOR);
    // With several agents at work, each label says whose change it is.
    const who = agent && this.severalAgents ? `${escapeHtml(agent.name)} · ` : "";
    for (const change of this.highlight.diff.changes) {
      const el = elementAtPath(root, change.path);
      if (!el) continue;
      const rect = frame.clientRectOf(el);
      if (rect.width <= 0 || rect.height <= 0) continue;
      const label = document.createElement("div");
      label.className = `dm-ui-remote-label is-${change.kind}`;
      if (change.kind === "added") {
        label.innerHTML = `<b>${who}New</b>`;
      } else if (change.before !== undefined && change.after !== undefined) {
        // The canvas shows the new text; the label shows the old one, edits marked.
        const old = diffWords(change.before, change.after)
          .filter((p) => p.type !== "ins")
          .map((p) => (p.type === "del" ? `<del>${escapeHtml(p.text)}</del>` : escapeHtml(p.text)))
          .join("");
        label.innerHTML = `<b>${who}Before</b><span>${old || "<i>empty</i>"}</span>`;
      } else {
        label.innerHTML = `<b>${who}Edited</b>`;
      }
      const left = Math.max(4, rect.left - hostRect.left);
      label.style.left = `${left}px`;
      label.style.maxWidth = `${Math.max(180, Math.min(rect.width, hostRect.width - left - 8))}px`;
      layer.appendChild(label);
      // Above the element when there is room, otherwise just inside its top.
      const top = rect.top - hostRect.top;
      label.style.top = `${top}px`;
      label.dataset.place = top > 34 ? "above" : "inside";
    }
    if (layer.childElementCount) {
      overlayHost.appendChild(layer);
      this.labelsEl = layer;
    }
  }

  private flashThumb(slideId: string): void {
    const item = this.host.thumbItem(slideId);
    if (!item) return;
    item.removeAttribute("data-remote-changed");
    // Restarts the animation when the same slide changes again.
    void item.offsetWidth;
    item.setAttribute("data-remote-changed", "");
    window.setTimeout(() => item.removeAttribute("data-remote-changed"), 6000);
  }

  // ---------- Bar and change list ----------

  private slideLabel(slideId: string | null | undefined, asButton = true): string {
    const slides = this.host.slides();
    const idx = slideId ? slides.findIndex((s) => s.id === slideId) : -1;
    if (idx < 0) return slideId ? `<span class="dm-ui-agent-slide is-gone">Deleted slide</span>` : "";
    const slide = slides[idx];
    const here = slide.id === this.host.activeSlideId();
    const inner = `Slide ${idx + 1}<span>${escapeHtml(slide.title)}</span>`;
    if (!asButton) return `<span class="dm-ui-agent-slide is-static">${inner}</span>`;
    return `<button type="button" class="dm-ui-agent-slide${here ? " is-here" : ""}" data-agent-slide="${escapeHtml(
      slide.id,
    )}"${here ? ' aria-current="true"' : ""}>${inner}</button>`;
  }

  private agentAvatar(agent: AgentRef, working: boolean): string {
    const color = escapeHtml(agent.color);
    return `<span class="dm-ui-avatar dm-ui-avatar--sm dm-ui-avatar--agent${working ? " is-working" : ""}" style="background:${color};--dm-agent-color:${color}" title="${escapeHtml(
      agent.name,
    )}" aria-hidden="true">${escapeHtml(agentInitials(agent.name))}</span>`;
  }

  private renderFollow(): void {
    const el = this.followEl;
    const working = this.agents.filter((a) => this.followed(a.sessionId)).length;
    const only = this.followOnly ? this.known.get(this.followOnly) : undefined;
    el.classList.toggle("is-active", this.follow);
    el.classList.toggle("is-working", working > 0);
    el.setAttribute("aria-pressed", String(this.follow));
    el.dataset.tip = this.follow
      ? only
        ? `Following only ${only.name}: the editor shows each slide it changes. Click to stop.`
        : working
          ? `Following ${working > 1 ? "your AI agents" : "your AI agent"}: the editor shows each slide it changes. Click to stop.`
          : "On: when your AI agent works on this deck, the editor shows each slide it changes. Agents of others only when you pick Follow in the agent bar."
      : "Off: click to show each slide your AI agent changes.";
  }

  /** Turns following on and shows where a followed agent is now. */
  private followNow(): void {
    this.queue = [];
    const agent = this.agents.find((a) => a.slideId && this.follows(a.sessionId));
    if (agent?.slideId) this.enqueue(agent.slideId, agent.sessionId);
  }

  private readonly toggleFollow = (): void => {
    this.follow = !this.follow;
    writeFollowAgent(this.follow);
    if (!this.follow) this.queue = [];
    else this.followNow();
    this.render();
  };

  private render(): void {
    if (this.destroyed) return;
    this.renderFollow();
    const agents = this.agents;
    if (agents.length === 0 && this.journal.length === 0) {
      this.barEl.hidden = true;
      this.barEl.innerHTML = "";
      this.panelOpen = false;
      return;
    }
    const several = this.severalAgents;
    const ownAgents = agents.filter((a) => this.isOwn(a.sessionId)).length;
    const rows = agents.length
      ? agents
          .slice(0, MAX_AGENT_ROWS)
          .map((agent) => {
            const following = this.followOnly === agent.sessionId;
            const name = escapeHtml(agent.name);
            // Your own agents are followed anyway: a choice only among several.
            // Someone else's agent is followed only when you pick it here.
            const own = this.isOwn(agent.sessionId);
            const choice = own
              ? ownAgents > 1 || following
                ? { label: "Follow only", tip: `Follow only ${name}`, back: "Follow all your agents again" }
                : null
              : { label: "Follow", tip: `Show each slide ${name} changes, instead of your own agent's`, back: "Stop following, back to your own agent" };
            const followOne = choice
              ? `<button type="button" class="dm-ui-agent-only${following ? " is-active" : ""}" data-agent-follow="${escapeHtml(
                  agent.sessionId,
                )}" aria-pressed="${following}" data-tip="${following ? choice.back : choice.tip}" data-tip-pos="bottom">${
                  following ? "Following" : choice.label
                }</button>`
              : "";
            return `
              <span class="dm-ui-agent-row" style="--dm-agent-color:${escapeHtml(agent.color)}">
                ${this.agentAvatar(agent, true)}
                <span class="dm-ui-agent-now"><span class="dm-ui-agent-name">${escapeHtml(agent.name)}</span><b>${escapeHtml(
                  agent.activity || "Working",
                )}</b>${this.slideLabel(agent.slideId)}</span>
                ${followOne}
              </span>`;
          })
          .join("")
      : (() => {
          const last = this.journal[0]?.agent ?? [...this.known.values()].pop() ?? UNKNOWN_AGENT;
          return `
            <span class="dm-ui-agent-row">
              ${this.agentAvatar(last, false)}
              <span class="dm-ui-agent-now"><b>${several ? "Agents finished" : `${escapeHtml(last.name)} finished`}</b></span>
            </span>`;
        })();
    const more =
      agents.length > MAX_AGENT_ROWS
        ? `<span class="dm-ui-agent-note">+${agents.length - MAX_AGENT_ROWS} more agent${agents.length - MAX_AGENT_ROWS === 1 ? "" : "s"}</span>`
        : "";
    // One agent tints the bar in its color; several share the neutral agent violet.
    const tint = agents.length === 1 ? agents[0].color : agents.length === 0 && !several ? this.journal[0]?.agent.color : undefined;
    if (tint) this.barEl.style.setProperty("--dm-agent-color", tint);
    else this.barEl.style.removeProperty("--dm-agent-color");
    const unseenCount = this.unseen.size;
    const tour =
      this.touring && this.queue.length
        ? `<span class="dm-ui-agent-note">Showing changes · ${this.queue.length} more</span>`
        : unseenCount
          ? `<span class="dm-ui-agent-note">${unseenCount} slide${unseenCount === 1 ? "" : "s"} with unseen changes</span>`
          : "";
    // Presence updates redraw the bar often; keep the reading position in the list.
    const scrollTop = this.barEl.querySelector(".dm-ui-agent-panel-list")?.scrollTop ?? 0;
    this.barEl.hidden = false;
    this.barEl.classList.toggle("is-idle", agents.length === 0);
    this.barEl.classList.toggle("is-multi", Math.min(agents.length, MAX_AGENT_ROWS) > 1);
    this.barEl.innerHTML = `
      <span class="dm-ui-agent-rows">${rows}${more}</span>
      ${tour}
      <span class="dm-ui-agent-actions">
        ${
          this.journal.length
            ? `<button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost${
                this.panelOpen ? " is-active" : ""
              }" data-agent="changes" aria-expanded="${this.panelOpen}">Changes <span class="dm-ui-agent-count">${
                this.journal.length
              }</span>${icon("chevron-down", 12)}</button>`
            : ""
        }
      </span>
      ${this.panelOpen ? this.renderPanel() : ""}
    `;
    const list = this.barEl.querySelector(".dm-ui-agent-panel-list");
    if (list) list.scrollTop = scrollTop;
  }

  private renderPanel(): string {
    const several = this.severalAgents;
    const items = this.journal
      .map((entry) => {
        const lines: string[] = [];
        if (entry.created) lines.push(`<li class="is-note">Added this slide</li>`);
        if (entry.titleBefore !== undefined && entry.titleAfter !== undefined) {
          lines.push(
            `<li><span class="dm-ui-change-what">Title</span><span class="dm-ui-change-text">${wordDiffHtml(
              entry.titleBefore,
              entry.titleAfter,
            )}</span></li>`,
          );
        }
        if (!entry.created && entry.diff.rewritten) {
          lines.push(`<li class="is-note">Rewrote most of the slide</li>`);
        } else if (!entry.created) {
          let silent = 0;
          for (const change of entry.diff.changes) {
            if (change.kind === "changed" && change.before !== undefined && change.after !== undefined) {
              lines.push(
                `<li><span class="dm-ui-change-what">${escapeHtml(change.tag)}</span><span class="dm-ui-change-text">${wordDiffHtml(
                  change.before,
                  change.after,
                )}</span></li>`,
              );
            } else if (change.kind === "added" && change.after) {
              lines.push(
                `<li><span class="dm-ui-change-what">+ ${escapeHtml(change.tag)}</span><span class="dm-ui-change-text"><ins class="dm-ui-diff-ins">${escapeHtml(
                  change.after,
                )}</ins></span></li>`,
              );
            } else {
              silent++;
            }
          }
          for (const text of entry.diff.removedTexts) {
            lines.push(
              `<li><span class="dm-ui-change-what">−</span><span class="dm-ui-change-text"><del class="dm-ui-diff-del">${escapeHtml(
                text,
              )}</del></span></li>`,
            );
          }
          if (silent) {
            lines.push(`<li class="is-note">${silent} element${silent === 1 ? "" : "s"} restyled or rearranged</li>`);
          }
          if (lines.length === 0) {
            lines.push(`<li class="is-note">${escapeHtml(describeDiff(entry.diff))}</li>`);
          }
        }
        const time = new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        const who = several
          ? `<span class="dm-ui-agent-chip" style="--dm-agent-color:${escapeHtml(entry.agent.color)}">${escapeHtml(
              entry.agent.name,
            )}</span>`
          : "";
        return `
          <section class="dm-ui-change">
            <header>${this.slideLabel(entry.slideId)}${who}<time>${escapeHtml(time)}</time></header>
            <ul>${lines.join("")}</ul>
          </section>`;
      })
      .join("");
    return `
      <div class="dm-ui-agent-panel" role="dialog" aria-label="Changes by AI agents">
        <div class="dm-ui-agent-panel-head">
          <b>${several ? "Changes by AI agents" : "Changes by the agent"}</b>
          <span>Newest first · click a slide to see it</span>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost" data-agent="clear">Clear</button>
        </div>
        <div class="dm-ui-agent-panel-list">${items}</div>
      </div>`;
  }

  private readonly handleBarClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    const followId = target.closest<HTMLElement>("[data-agent-follow]")?.dataset.agentFollow;
    if (followId !== undefined) {
      this.followOnly = this.followOnly === followId ? null : followId;
      if (!this.follow) {
        this.follow = true;
        writeFollowAgent(true);
      }
      this.followNow();
      this.render();
      return;
    }
    const action = target.closest<HTMLElement>("[data-agent]")?.dataset.agent;
    if (action === "changes") {
      this.panelOpen = !this.panelOpen;
      this.render();
      return;
    }
    if (action === "clear") {
      this.journal = [];
      this.unseen.clear();
      this.panelOpen = false;
      this.decorateThumbs();
      this.render();
      return;
    }
    const slideId = target.closest<HTMLElement>("[data-agent-slide]")?.dataset.agentSlide;
    if (!slideId) return;
    this.queue = [];
    this.panelOpen = false;
    const entry = this.journal.find((j) => j.slideId === slideId);
    if (this.host.activeSlideId() === slideId) {
      // Already here: show its latest changes again.
      const slide = this.host.slides().find((s) => s.id === slideId);
      if (slide && entry) {
        this.showHighlight(
          slideId,
          entry.created ? { ...emptyDiff(), rewritten: true } : diffSlideHtml(entry.beforeHtml, slide.html),
          entry.agent,
        );
      }
      this.render();
      return;
    }
    // slideShown() shows unseen changes; seen ones are shown again from the journal.
    if (entry && !this.unseen.has(slideId)) {
      const slide = this.host.slides().find((s) => s.id === slideId);
      if (slide) {
        this.unseen.set(slideId, {
          baseHtml: entry.beforeHtml,
          baseTitle: slide.title,
          created: entry.created,
          agent: entry.agent,
        });
      }
    }
    void this.host.goToSlide(slideId);
  };

  private readonly handleOutside = (e: PointerEvent): void => {
    if (!this.panelOpen) return;
    if (this.barEl.contains(e.target as Node)) return;
    this.panelOpen = false;
    this.render();
  };

  private readonly handleKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape" && this.panelOpen) {
      e.stopPropagation();
      this.panelOpen = false;
      this.render();
    }
  };
}
