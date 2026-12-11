import type { PresenceUser } from "./schema.js";

/** The deck owner's actor id, in presence and as comment author. Their agents carry it too. */
export const ADMIN_ACTOR_ID = "admin";

/** Someone who typed, clicked or scrolled within this long counts as active. */
export const ACTIVE_WITHIN_MS = 2 * 60 * 1000;

/**
 * - `working`: an AI agent (it only shows while it makes calls)
 * - `active`: used the page in the last two minutes
 * - `online`: tab open, activity unknown (a client from before this was reported)
 * - `idle`: tab open and in front, but untouched for a while
 * - `away`: tab in the background
 */
export type PresenceStatus = "working" | "active" | "online" | "idle" | "away";

const STATUS_RANK: Record<PresenceStatus, number> = { working: 0, active: 1, online: 2, idle: 3, away: 4 };

/** One person (all their tabs) or one agent, as the avatar stack shows them. */
export interface PresencePerson {
  /** actorId for people, sessionId for agents (a person's agent shares their actorId). */
  key: string;
  /** The session that speaks for them: the most recently used one. */
  user: PresenceUser;
  /** Their open tabs on this deck. */
  sessions: PresenceUser[];
  status: PresenceStatus;
  /** Last use, in server milliseconds; null when unknown. */
  lastActiveMs: number | null;
}

function lastActiveMs(user: PresenceUser): number | null {
  const ms = user.lastActiveAt ? Date.parse(user.lastActiveAt) : Number.NaN;
  return Number.isFinite(ms) ? ms : null;
}

export function presenceStatus(user: PresenceUser, nowMs: number): PresenceStatus {
  if (user.kind === "agent") return "working";
  if (user.hidden) return "away";
  const last = lastActiveMs(user);
  if (last === null) return "online";
  return nowMs - last <= ACTIVE_WITHIN_MS ? "active" : "idle";
}

/**
 * Groups presence sessions into people, best status first. The viewer's own
 * tabs are left out: the stack shows who else is here.
 */
export function groupPresence(
  users: PresenceUser[],
  options: { selfSessionId?: string | null; nowMs: number },
): PresencePerson[] {
  const selfActorId = options.selfSessionId
    ? users.find((u) => u.sessionId === options.selfSessionId && u.kind !== "agent")?.actorId
    : undefined;
  const groups = new Map<string, PresenceUser[]>();
  for (const user of users) {
    if (user.sessionId === options.selfSessionId) continue;
    const agent = user.kind === "agent";
    if (!agent && selfActorId !== undefined && user.actorId === selfActorId) continue;
    const key = agent ? user.sessionId : user.actorId;
    const list = groups.get(key);
    if (list) list.push(user);
    else groups.set(key, [user]);
  }

  const people: PresencePerson[] = [];
  for (const [key, sessions] of groups) {
    const ranked = sessions
      .map((user) => ({ user, status: presenceStatus(user, options.nowMs), last: lastActiveMs(user) }))
      .sort((a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || (b.last ?? 0) - (a.last ?? 0));
    const best = ranked[0];
    const lasts = ranked.map((r) => r.last).filter((ms): ms is number => ms !== null);
    people.push({
      key,
      user: best.user,
      sessions: ranked.map((r) => r.user),
      status: best.status,
      lastActiveMs: lasts.length ? Math.max(...lasts) : null,
    });
  }
  return people.sort(
    (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || (b.lastActiveMs ?? 0) - (a.lastActiveMs ?? 0),
  );
}

/** "just now", "4 min ago", "2 h ago", "3 days ago". */
export function formatAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 45) return "just now";
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
