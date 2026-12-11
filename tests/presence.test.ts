import { describe, expect, it } from "vitest";
import { formatAgo, groupPresence, presenceStatus } from "../src/shared/presence.js";
import type { PresenceUser } from "../src/shared/schema.js";

const NOW = Date.parse("2026-12-11T10:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function user(partial: Partial<PresenceUser> & Pick<PresenceUser, "sessionId" | "actorId">): PresenceUser {
  return {
    name: partial.actorId,
    role: "editor",
    color: "#000",
    slideId: null,
    mode: "viewing",
    updatedAt: ago(0),
    ...partial,
  };
}

describe("presence status", () => {
  it("tells someone at work from an open tab", () => {
    expect(presenceStatus(user({ sessionId: "a", actorId: "a", lastActiveAt: ago(30_000) }), NOW)).toBe("active");
    expect(presenceStatus(user({ sessionId: "a", actorId: "a", lastActiveAt: ago(10 * 60_000) }), NOW)).toBe("idle");
    expect(presenceStatus(user({ sessionId: "a", actorId: "a", lastActiveAt: ago(0), hidden: true }), NOW)).toBe("away");
    expect(presenceStatus(user({ sessionId: "a", actorId: "a" }), NOW)).toBe("online");
    expect(presenceStatus(user({ sessionId: "m", actorId: "m", kind: "agent" }), NOW)).toBe("working");
  });

  it("shows each person once, best tab first, and leaves out the viewer's own tabs", () => {
    const people = groupPresence(
      [
        user({ sessionId: "me-1", actorId: "me" }),
        user({ sessionId: "me-2", actorId: "me", lastActiveAt: ago(0) }),
        user({ sessionId: "anna-old", actorId: "anna", lastActiveAt: ago(40 * 60_000), hidden: true }),
        user({ sessionId: "ben", actorId: "ben", lastActiveAt: ago(5 * 60_000) }),
        user({ sessionId: "anna-new", actorId: "anna", lastActiveAt: ago(20_000), slideId: "02" }),
        // A person's agent shares their actorId but is its own entry.
        user({ sessionId: "mcp-agent:abc", actorId: "me", kind: "agent", name: "My agent" }),
      ],
      { selfSessionId: "me-1", nowMs: NOW },
    );
    expect(people.map((p) => [p.key, p.status])).toEqual([
      ["mcp-agent:abc", "working"],
      ["anna", "active"],
      ["ben", "idle"],
    ]);
    const anna = people[1];
    expect(anna.user.sessionId).toBe("anna-new");
    expect(anna.sessions).toHaveLength(2);
    expect(anna.lastActiveMs).toBe(NOW - 20_000);
  });

  it("says how long ago in plain words", () => {
    expect(formatAgo(10_000)).toBe("just now");
    expect(formatAgo(4 * 60_000)).toBe("4 min ago");
    expect(formatAgo(2 * 3600_000)).toBe("2 h ago");
    expect(formatAgo(30 * 3600_000)).toBe("yesterday");
    expect(formatAgo(3 * 24 * 3600_000)).toBe("3 days ago");
  });
});
