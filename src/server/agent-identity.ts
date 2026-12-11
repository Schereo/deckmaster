import crypto from "node:crypto";
import { ADMIN_ACTOR_ID } from "../shared/presence.js";

/**
 * Who an MCP agent is, as far as the editor shows it. Agents on the API token
 * all share it, so for them this is a label, not an identity check: an agent
 * can name itself (X-Decktron-Agent header or ?agent= on the MCP URL),
 * otherwise the client is guessed from its User-Agent. Agents with the same
 * label are kept apart by where their requests come from, hashed with a key
 * that lives only in this process, so nobody can read an address back from
 * the id. An invited person's agent (own agent token) is "<Name>'s agent".
 */
export interface AgentIdentity {
  /** Presence session, "mcp-agent:<hash>". Stable while the server runs. */
  sessionId: string;
  /** Shown name: the declared one, else the client, else "AI Agent". */
  name: string;
  /** The client program, when known and not already the name. */
  client?: string;
  color: string;
  /**
   * The invited person behind it, so revoking them clears their agent too.
   * Unset for the admin's agents (see agentOwnerId).
   */
  actorId?: string;
  /** That person's role; agents on the API token count as editors. */
  role?: "editor" | "reviewer";
}

export const AGENT_SESSION_PREFIX = "mcp-agent";
export const DEFAULT_AGENT_NAME = "AI Agent";
const MAX_NAME = 40;

/** Distinct from each other in both themes; violet first, the agent color everyone knows. */
const AGENT_COLORS = ["#8b5cf6", "#0d9488", "#db2777", "#d97706", "#2563eb", "#65a30d", "#dc2626", "#7c3aed"];

const KNOWN_CLIENTS: Array<[RegExp, string]> = [
  [/claude[- ]?code|claude-cli/i, "Claude Code"],
  [/codex/i, "Codex"],
  [/cursor/i, "Cursor"],
  [/windsurf|codeium/i, "Windsurf"],
  [/copilot|vscode|visual studio code/i, "VS Code"],
  [/zed/i, "Zed"],
  [/claude/i, "Claude"],
  [/chatgpt|openai/i, "ChatGPT"],
  [/gemini/i, "Gemini"],
];

const processKey = crypto.randomBytes(32);

/** Printable, single-line, short. Empty when nothing usable is left. */
export function cleanAgentName(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_NAME)
    .trim();
}

export function clientFromUserAgent(userAgent: string | null | undefined): string | undefined {
  if (!userAgent) return undefined;
  return KNOWN_CLIENTS.find(([pattern]) => pattern.test(userAgent))?.[1];
}

/**
 * Header values arrive as Latin-1. Clients that send a name as UTF-8 bytes
 * ("Jörg") get it back as text; anything else stays as it came.
 */
function headerText(value: string | null): string {
  if (!value || !/[\u0080-\u00ff]/.test(value)) return value ?? "";
  const text = Buffer.from(value, "latin1").toString("utf8");
  return text.includes("\ufffd") ? value : text;
}

export function agentIdentityFromRequest(req: Request, address: string): AgentIdentity {
  let declared = cleanAgentName(headerText(req.headers.get("x-decktron-agent")));
  if (!declared) {
    try {
      declared = cleanAgentName(new URL(req.url).searchParams.get("agent"));
    } catch {
      // A request URL always parses; nothing to do otherwise.
    }
  }
  const userAgent = req.headers.get("user-agent") ?? "";
  const client = clientFromUserAgent(userAgent);
  const hash = crypto
    .createHmac("sha256", processKey)
    .update(`${declared}\u0000${userAgent}\u0000${address}`)
    .digest();
  const name = declared || client || DEFAULT_AGENT_NAME;
  return {
    sessionId: `${AGENT_SESSION_PREFIX}:${hash.toString("hex").slice(0, 12)}`,
    name,
    ...(client && client !== name ? { client } : {}),
    color: AGENT_COLORS[hash[0] % AGENT_COLORS.length],
  };
}

/**
 * The agent of an invited person, connected with their own agent token. Its
 * name is fixed ("Anna's agent", no header can change it) and it takes the
 * person's color. Two programs of the same person show as two agents.
 */
export function collaboratorAgentIdentity(
  req: Request,
  person: { id: string; name: string; color: string; role: "editor" | "reviewer" },
): AgentIdentity {
  const userAgent = req.headers.get("user-agent") ?? "";
  const client = clientFromUserAgent(userAgent);
  const hash = crypto
    .createHmac("sha256", processKey)
    .update(`collaborator\u0000${person.id}\u0000${client ?? userAgent}`)
    .digest();
  const owner = cleanAgentName(person.name).slice(0, MAX_NAME - 8).trim() || "Guest";
  return {
    sessionId: `${AGENT_SESSION_PREFIX}:${hash.toString("hex").slice(0, 12)}`,
    name: `${owner}'s agent`,
    ...(client ? { client } : {}),
    color: person.color,
    actorId: person.id,
    role: person.role,
  };
}

/**
 * One of the admin's own agents, connected with a token made for it. The
 * name comes with the token (headers cannot change it); the color stays the
 * same across restarts.
 */
export function adminAgentIdentity(req: Request, token: { id: string; name: string }): AgentIdentity {
  const userAgent = req.headers.get("user-agent") ?? "";
  const client = clientFromUserAgent(userAgent);
  const hash = crypto
    .createHmac("sha256", processKey)
    .update(`admin-token\u0000${token.id}\u0000${client ?? userAgent}`)
    .digest();
  const name = cleanAgentName(token.name) || client || DEFAULT_AGENT_NAME;
  const colorIndex = crypto.createHash("sha256").update(token.id).digest()[0] % AGENT_COLORS.length;
  return {
    sessionId: `${AGENT_SESSION_PREFIX}:${hash.toString("hex").slice(0, 12)}`,
    name,
    ...(client && client !== name ? { client } : {}),
    color: AGENT_COLORS[colorIndex],
  };
}

/** For callers without a request (tests, internal use). */
export const DEFAULT_AGENT: AgentIdentity = Object.freeze({
  sessionId: AGENT_SESSION_PREFIX,
  name: DEFAULT_AGENT_NAME,
  color: AGENT_COLORS[0],
});

/**
 * Whose agent it is: the invited person's, else the admin's. The API token and
 * the agent tokens made in the connect dialog belong to the admin. Editors
 * follow their own agents only.
 */
export function agentOwnerId(agent: AgentIdentity): string {
  return agent.actorId ?? ADMIN_ACTOR_ID;
}

export function isAgentSessionId(sessionId: string): boolean {
  return sessionId === AGENT_SESSION_PREFIX || sessionId.startsWith(`${AGENT_SESSION_PREFIX}:`);
}
