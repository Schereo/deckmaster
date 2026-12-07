import type { PresenceUser } from "../shared/schema.js";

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

const PRESENCE_TTL_MS = 45_000;

interface DeckRoom {
  presence: Map<string, PresenceUser>;
  subscribers: Set<CollabSubscriber>;
}

/**
 * In-memory per-deck presence & SSE event hub.
 * Presence expires cleanly after 45s without heartbeat or immediately on beacon leave.
 */
export class CollabHub {
  private readonly rooms = new Map<string, DeckRoom>();
  private readonly cleanupTimer: NodeJS.Timeout;

  constructor() {
    this.cleanupTimer = setInterval(() => this.pruneExpired(), 15_000);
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

  listPresence(slug: string): PresenceUser[] {
    const room = this.rooms.get(slug);
    if (!room) return [];
    const now = Date.now();
    const active: PresenceUser[] = [];
    for (const [sid, user] of room.presence.entries()) {
      if (now - Date.parse(user.updatedAt) > PRESENCE_TTL_MS) {
        room.presence.delete(sid);
      } else {
        active.push(user);
      }
    }
    return active;
  }

  upsertPresence(slug: string, user: Omit<PresenceUser, "updatedAt">): PresenceUser[] {
    const room = this.getRoom(slug);
    room.presence.set(user.sessionId, {
      ...user,
      updatedAt: new Date().toISOString(),
    });
    const list = this.listPresence(slug);
    this.broadcast(slug, "presence", { users: list });
    return list;
  }

  removePresence(slug: string, sessionId: string): PresenceUser[] {
    const room = this.rooms.get(slug);
    if (!room) return [];
    if (room.presence.delete(sessionId)) {
      const list = this.listPresence(slug);
      this.broadcast(slug, "presence", { users: list });
      return list;
    }
    return this.listPresence(slug);
  }

  subscribe(slug: string, fn: CollabSubscriber): () => void {
    const room = this.getRoom(slug);
    room.subscribers.add(fn);
    return () => {
      room.subscribers.delete(fn);
      if (room.subscribers.size === 0 && room.presence.size === 0) {
        this.rooms.delete(slug);
      }
    };
  }

  broadcast(slug: string, event: CollabEventName, data: unknown): void {
    const room = this.rooms.get(slug);
    if (!room) return;
    for (const sub of room.subscribers) {
      try {
        sub(event, data);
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
        if (now - Date.parse(user.updatedAt) > PRESENCE_TTL_MS) {
          room.presence.delete(sid);
          changed = true;
        }
      }
      if (changed) {
        this.broadcast(slug, "presence", { users: Array.from(room.presence.values()) });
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
