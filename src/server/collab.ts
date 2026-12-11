import type { PresenceUser } from "../shared/schema.js";
import { type AgentIdentity, DEFAULT_AGENT, agentOwnerId, isAgentSessionId } from "./agent-identity.js";

export type CollabEventName =
  | "presence"
  | "slide_updated"
  | "slide_created"
  | "slide_deleted"
  | "slides_reordered"
  | "deck_updated"
  | "comment_added"
  | "comment_updated"
  | "comment_deleted"
  | "sync_imported"
  | "collaborator_revoked";

export type CollabSubscriber = (event: CollabEventName, data: unknown) => void;

/** Who holds a live stream, so it can be closed when their access ends. */
export interface CollabSubscriberInfo {
  /** "admin" or the collaborator's id. */
  actorId?: string;
  /** Set for invited collaborators. */
  collaboratorId?: string;
  /** Ends the stream (after already queued events are delivered). */
  close?: () => void;
}

export interface CollabLimits {
  /**
   * Live streams one person may hold on one deck; opening another closes their
   * oldest (most likely a tab whose network went away without a goodbye).
   * People keep a few tabs open; 20 is far above that.
   */
  maxStreamsPerActor: number;
  /** Presence sessions (tabs) one person may have on one deck; the oldest is dropped beyond it. */
  maxPresenceSessionsPerActor: number;
  /**
   * Bytes a stream may have queued but not yet sent to a client that stopped
   * reading. A stream beyond it is dropped (the browser reconnects). One event
   * is always let through on an empty queue, however large, so a big slide or
   * deck CSS never trips it by itself.
   */
  maxBacklogBytes: number;
  /**
   * Interval of the keep-alive ping on each stream. Each ping also re-checks
   * that the stream's owner still has access (revoked, expired, deck deleted).
   */
  keepAliveMs: number;
}

export const DEFAULT_COLLAB_LIMITS: CollabLimits = Object.freeze({
  maxStreamsPerActor: 20,
  maxPresenceSessionsPerActor: 20,
  maxBacklogBytes: 16 * 1024 * 1024,
  keepAliveMs: 20_000,
});

const PRESENCE_TTL_MS = 45_000;
/**
 * A tab in the background stays listed longer: browsers slow its timers down
 * to about one heartbeat a minute. Closing it still ends the session at once.
 */
export const HIDDEN_PRESENCE_TTL_MS = 150_000;
/**
 * An agent sends no heartbeat, only tool calls; it counts as present for this
 * long after its last one (long tools refresh it while they run).
 */
export const AGENT_PRESENCE_TTL_MS = 20_000;

export interface AgentActivity {
  /** The slide it works on; null for the deck as a whole, undefined to keep the last one. */
  slideId?: string | null;
  /** Short, generic description, e.g. "Editing slide". */
  activity: string;
}

function presenceTtl(user: PresenceUser): number {
  if (user.kind === "agent") return AGENT_PRESENCE_TTL_MS;
  return user.hidden ? HIDDEN_PRESENCE_TTL_MS : PRESENCE_TTL_MS;
}

/** A presence event: the people on the deck, and the server's clock so viewers can tell how long ago things were. */
export function presencePayload(users: PresenceUser[]): { users: PresenceUser[]; now: string } {
  return { users, now: new Date().toISOString() };
}

interface SubscriberRecord extends CollabSubscriberInfo {
  fn: CollabSubscriber;
  openedAt: number;
}

interface DeckRoom {
  presence: Map<string, PresenceUser>;
  subscribers: Set<SubscriberRecord>;
}

/**
 * In-memory per-deck presence & SSE event hub.
 * Presence expires cleanly after 45s without heartbeat or immediately on beacon leave.
 */
export class CollabHub {
  readonly limits: CollabLimits;
  private readonly rooms = new Map<string, DeckRoom>();
  private readonly cleanupTimer: NodeJS.Timeout;
  private openCounter = 0;

  constructor(limits: Partial<CollabLimits> = {}) {
    this.limits = { ...DEFAULT_COLLAB_LIMITS, ...limits };
    this.cleanupTimer = setInterval(() => this.pruneExpired(), 5_000);
    this.cleanupTimer.unref();
  }

  private getRoom(slug: string): DeckRoom {
    let room = this.rooms.get(slug);
    if (!room) {
      room = {
        presence: new Map(),
        subscribers: new Set(),
      };
      this.rooms.set(slug, room);
    }
    return room;
  }

  private dropRoomIfIdle(slug: string, room: DeckRoom): void {
    if (room.subscribers.size === 0 && room.presence.size === 0 && this.rooms.get(slug) === room) {
      this.rooms.delete(slug);
    }
  }

  listPresence(slug: string): PresenceUser[] {
    const room = this.rooms.get(slug);
    if (!room) return [];
    const now = Date.now();
    const active: PresenceUser[] = [];
    for (const [sid, user] of room.presence.entries()) {
      if (now - Date.parse(user.updatedAt) > presenceTtl(user)) {
        room.presence.delete(sid);
      } else {
        active.push(user);
      }
    }
    return active;
  }

  /**
   * Adds or refreshes a presence session. Returns null, and changes nothing,
   * when the session id already belongs to someone else: a session can only
   * be updated by the person who started it.
   */
  upsertPresence(slug: string, user: Omit<PresenceUser, "updatedAt">): PresenceUser[] | null {
    // Agent sessions ("mcp-agent…") are set by MCP calls only.
    if (isAgentSessionId(user.sessionId)) return null;
    const room = this.getRoom(slug);
    const existing = room.presence.get(user.sessionId);
    if (existing && existing.actorId !== user.actorId) {
      this.dropRoomIfIdle(slug, room);
      return null;
    }
    // Emails are for the admin's collaborator list only, never for presence.
    const { email: _email, ...publicUser } = user;
    room.presence.delete(user.sessionId);
    room.presence.set(user.sessionId, {
      ...publicUser,
      updatedAt: new Date().toISOString(),
    });
    // Oldest sessions of this person beyond the cap go (the map is in update order).
    // A person's own agent shares their actorId (see agentActivity) but is not one of their sessions.
    const own = [...room.presence.entries()].filter(([, u]) => u.actorId === user.actorId && u.kind !== "agent");
    for (const [sid] of own.slice(0, Math.max(0, own.length - this.limits.maxPresenceSessionsPerActor))) {
      room.presence.delete(sid);
    }
    const list = this.listPresence(slug);
    this.broadcast(slug, "presence", presencePayload(list));
    return list;
  }

  /**
   * Removes a presence session. With `actorId`, only a session of that person
   * is removed, so nobody can sign someone else out of a deck.
   */
  removePresence(slug: string, sessionId: string, actorId?: string): PresenceUser[] {
    const room = this.rooms.get(slug);
    if (!room) return [];
    const existing = room.presence.get(sessionId);
    // An agent shares its person's actorId, but only the server ends its entry.
    const own = actorId === undefined || (existing?.actorId === actorId && !isAgentSessionId(sessionId));
    if (existing && own) {
      room.presence.delete(sessionId);
      const list = this.listPresence(slug);
      this.broadcast(slug, "presence", presencePayload(list));
      this.dropRoomIfIdle(slug, room);
      return list;
    }
    return this.listPresence(slug);
  }

  /**
   * Shows what the MCP agent is doing on a deck, as a presence entry everyone
   * on the deck sees. Nothing is kept for a deck nobody has open.
   */
  agentActivity(slug: string, info: AgentActivity, agent: AgentIdentity = DEFAULT_AGENT): void {
    const room = this.rooms.get(slug);
    if (!room || room.subscribers.size === 0) return;
    const previous = room.presence.get(agent.sessionId);
    const slideId = info.slideId === undefined ? previous?.slideId ?? null : info.slideId;
    const now = new Date().toISOString();
    room.presence.delete(agent.sessionId);
    room.presence.set(agent.sessionId, {
      sessionId: agent.sessionId,
      actorId: agentOwnerId(agent),
      name: agent.name,
      ...(agent.client ? { client: agent.client } : {}),
      role: agent.role ?? "editor",
      color: agent.color,
      kind: "agent",
      slideId,
      mode: "editing",
      activity: info.activity.slice(0, 120),
      lastActiveAt: now,
      updatedAt: now,
    });
    this.broadcast(slug, "presence", presencePayload(this.listPresence(slug)));
  }

  /** Runs `work` while the agent shows as busy with `info`, refreshed so long tools do not time out. */
  async agentBusy<T>(
    slug: string,
    info: AgentActivity,
    work: () => Promise<T>,
    agent: AgentIdentity = DEFAULT_AGENT,
  ): Promise<T> {
    this.agentActivity(slug, info, agent);
    const keep = { ...info, slideId: undefined };
    const timer = setInterval(() => this.agentActivity(slug, keep, agent), AGENT_PRESENCE_TTL_MS / 2);
    timer.unref();
    try {
      return await work();
    } finally {
      clearInterval(timer);
    }
  }

  subscribe(slug: string, fn: CollabSubscriber, info: CollabSubscriberInfo = {}): () => void {
    const room = this.getRoom(slug);
    const record: SubscriberRecord = { ...info, fn, openedAt: ++this.openCounter };
    // Added first, so the room is never empty (and dropped) while older streams close.
    room.subscribers.add(record);
    if (info.actorId !== undefined) {
      const own = [...room.subscribers]
        .filter((sub) => sub.actorId === info.actorId && sub !== record)
        .sort((a, b) => a.openedAt - b.openedAt);
      const excess = own.length + 1 - this.limits.maxStreamsPerActor;
      for (const sub of own.slice(0, Math.max(0, excess))) {
        room.subscribers.delete(sub);
        sub.close?.();
      }
    }
    return () => {
      room.subscribers.delete(record);
      this.dropRoomIfIdle(slug, room);
    };
  }

  /** Number of live streams on a deck (for tests and diagnostics). */
  subscriberCount(slug: string): number {
    return this.rooms.get(slug)?.subscribers.size ?? 0;
  }

  /**
   * Ends every live stream and presence session of a collaborator, e.g. when
   * the admin revokes them. Events already queued (such as the revocation
   * notice) are still delivered before each stream closes.
   */
  disconnectCollaborator(slug: string, collaboratorId: string): void {
    const room = this.rooms.get(slug);
    if (!room) return;
    for (const sub of [...room.subscribers]) {
      if (sub.collaboratorId === collaboratorId) {
        room.subscribers.delete(sub);
        sub.close?.();
      }
    }
    let changed = false;
    for (const [sid, user] of [...room.presence.entries()]) {
      if (user.actorId === collaboratorId) {
        room.presence.delete(sid);
        changed = true;
      }
    }
    if (changed) {
      this.broadcast(slug, "presence", presencePayload(this.listPresence(slug)));
    }
    this.dropRoomIfIdle(slug, room);
  }

  /** Ends every live stream of a deck, e.g. after it was deleted. */
  disconnectDeck(slug: string): void {
    const room = this.rooms.get(slug);
    if (!room) return;
    for (const sub of [...room.subscribers]) {
      room.subscribers.delete(sub);
      sub.close?.();
    }
    room.presence.clear();
    this.dropRoomIfIdle(slug, room);
  }

  broadcast(slug: string, event: CollabEventName, data: unknown): void {
    const room = this.rooms.get(slug);
    if (!room) return;
    for (const sub of [...room.subscribers]) {
      try {
        sub.fn(event, data);
      } catch {
        // Ignore individual broken SSE subscriber; stream cleanup unsubscribes it.
      }
    }
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [slug, room] of this.rooms.entries()) {
      let changed = false;
      for (const [sid, user] of room.presence.entries()) {
        if (now - Date.parse(user.updatedAt) > presenceTtl(user)) {
          room.presence.delete(sid);
          changed = true;
        }
      }
      if (changed) {
        this.broadcast(slug, "presence", presencePayload(Array.from(room.presence.values())));
      }
      if (room.presence.size === 0 && room.subscribers.size === 0) {
        this.rooms.delete(slug);
      }
    }
  }

  dispose(): void {
    clearInterval(this.cleanupTimer);
    this.rooms.clear();
  }
}
