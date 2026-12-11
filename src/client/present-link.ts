/**
 * Keeps the presenter window (notes, previews, timer) and the audience window
 * (the slides alone, on the projector) of one presentation in step. Both are
 * tabs of the same browser on the same origin, so a BroadcastChannel carries
 * everything; nothing goes through the server. Either window can drive: a
 * clicker sends its keys to whichever window has focus.
 */

export type PresentRole = "presenter" | "audience";

/** A step number, or "end": every step of the slide shown (coming back to it). */
export type PresentStep = number | "end";

export type PresentMessage =
  /** A window opened or reloaded: the other one answers with its state. */
  | { type: "hello" }
  | { type: "state"; slideId: string; step: PresentStep }
  /** The laser pointer, as a fraction of the slide's width and height. */
  | { type: "laser"; x: number; y: number }
  | { type: "laser-off" }
  | { type: "black"; on: boolean }
  /** The window closes or reloads. */
  | { type: "bye" }
  /** The presenter ended the presentation: the audience window closes. */
  | { type: "end" };

const SESSION_ID = /^[a-z0-9]{8,32}$/;

export function newPresentSessionId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function isPresentSessionId(value: string | null | undefined): value is string {
  return typeof value === "string" && SESSION_ID.test(value);
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Only well-formed messages get through; anything else is dropped. */
function readMessage(data: unknown): { from: PresentRole; msg: PresentMessage } | null {
  if (!data || typeof data !== "object") return null;
  const { from, msg } = data as { from?: unknown; msg?: unknown };
  if (from !== "presenter" && from !== "audience") return null;
  if (!msg || typeof msg !== "object") return null;
  const m = msg as Record<string, unknown>;
  switch (m.type) {
    case "hello":
    case "laser-off":
    case "bye":
    case "end":
      return { from, msg: { type: m.type } };
    case "state": {
      const step = m.step === "end" ? "end" : Number(m.step);
      if (typeof m.slideId !== "string" || m.slideId.length > 200) return null;
      if (step !== "end" && (!Number.isInteger(step) || step < 0 || step > 1000)) return null;
      return { from, msg: { type: "state", slideId: m.slideId, step } };
    }
    case "laser": {
      const x = Number(m.x);
      const y = Number(m.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
      return { from, msg: { type: "laser", x: clamp01(x), y: clamp01(y) } };
    }
    case "black":
      return { from, msg: { type: "black", on: m.on === true } };
    default:
      return null;
  }
}

export class PresentLink {
  readonly role: PresentRole;
  readonly sessionId: string;
  private channel: BroadcastChannel | null;

  constructor(
    slug: string,
    sessionId: string,
    role: PresentRole,
    onMessage: (msg: PresentMessage, from: PresentRole) => void,
  ) {
    this.role = role;
    this.sessionId = sessionId;
    this.channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(`decktron-present:${slug}:${sessionId}`) : null;
    if (this.channel) {
      this.channel.onmessage = (ev: MessageEvent) => {
        const read = readMessage(ev.data);
        // Two presenter windows of one session would fight; each listens to the other role only.
        if (read && read.from !== this.role) onMessage(read.msg, read.from);
      };
    }
  }

  /** False where the browser has no BroadcastChannel (then nothing syncs). */
  get available(): boolean {
    return this.channel !== null;
  }

  post(msg: PresentMessage): void {
    this.channel?.postMessage({ from: this.role, msg });
  }

  close(): void {
    this.channel?.close();
    this.channel = null;
  }
}
