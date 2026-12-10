import type { DeckAccessRole } from "../shared/schema.js";
import { escapeHtml } from "../shared/utils.js";
import { createAgentToken, formatRelativeTime, getAgentTokenStatus, revokeAgentToken } from "./api.js";
import { icon } from "./ui/icons.js";
import { enhanceModal } from "./ui/modal.js";

/**
 * "Connect your AI agent": how to point Claude Code, Codex or any other MCP
 * client at this deck.
 * - The admin's agent uses the server's API token (all decks) and can name
 *   itself with ?agent= on the MCP URL (or the X-Decktron-Agent header), so
 *   several agents stay apart. The URL takes any name; headers only Latin-1.
 * - An invited person creates their own agent token here. It opens only this
 *   deck, with their role, and their agent shows as "<Name>'s agent".
 */

type Client = "claude" | "codex" | "json";

const CLIENTS: Array<[Client, string]> = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["json", "Other (JSON)"],
];

/** Printable, one line, short: it ends up in shell commands and config files. */
function cleanName(raw: string): string {
  return raw
    .replace(/[^\p{L}\p{N} '’._()-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

interface Setup {
  /** MCP endpoint, with ?agent=<name> when the admin named the agent. */
  url: string;
  serverName: string;
  /** The token itself, or null for "use the DECKTRON_API_TOKEN variable". */
  token: string | null;
}

function snippet(client: Client, s: Setup): string {
  const envVar = s.token ? "DECKTRON_AGENT_TOKEN" : "DECKTRON_API_TOKEN";
  if (client === "claude") {
    // Quoted: a "?" in the URL would be a glob pattern in zsh.
    return [
      `claude mcp add --transport http ${s.serverName} "${s.url}"`,
      `  --header "Authorization: Bearer ${s.token ?? `$${envVar}`}"`,
    ].join(" \\\n");
  }
  if (client === "codex") {
    return [
      ...(s.token ? [`# In your shell profile: export ${envVar}="${s.token}"`, ""] : []),
      "# ~/.codex/config.toml",
      `[mcp_servers.${s.serverName.replace(/-/g, "_")}]`,
      `url = "${s.url}"`,
      `bearer_token_env_var = "${envVar}"`,
    ].join("\n");
  }
  const headers = { Authorization: `Bearer ${s.token ?? "<DECKTRON_API_TOKEN>"}` };
  return JSON.stringify({ mcpServers: { [s.serverName]: { type: "http", url: s.url, headers } } }, null, 2);
}

export function openAgentConnectModal(params: {
  slug: string;
  deckTitle: string;
  role: DeckAccessRole;
  /** The invited person's name, for "<Name>'s agent". */
  personName?: string;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}): () => void {
  const { slug, deckTitle, role, onNotify } = params;
  const isAdmin = role === "admin";
  const url = `${window.location.origin}/mcp`;
  const agentLabel = `${params.personName?.trim() || "Your name"}’s agent`;

  let client: Client = "claude";
  let token: string | null = null;
  let status: { connected: boolean; createdAt: string | null } | null = null;
  let busy = false;

  const backdrop = document.createElement("div");
  backdrop.className = "dm-ui-modal-backdrop";
  backdrop.innerHTML = `
    <div class="dm-ui-modal dm-ui-modal--md dm-ui-agent-connect">
      <div class="dm-ui-modal-header">
        <h3 class="dm-ui-modal-title">Connect your AI agent<span>${escapeHtml(deckTitle)}</span></h3>
        <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--icon dm-ui-btn--ghost" aria-label="Close" data-close>${icon("x")}</button>
      </div>
      <div class="dm-ui-modal-body" data-body></div>
    </div>
  `;
  document.body.appendChild(backdrop);
  const body = backdrop.querySelector("[data-body]") as HTMLElement;
  const close = () => backdrop.remove();
  enhanceModal(backdrop, close);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      onNotify(`${what} copied`, "success");
    } catch {
      onNotify("Couldn’t copy. Select the text and press ⌘/Ctrl+C.", "error");
    }
  };

  const setupBlock = (setup: Setup | null): string => {
    const tabs = CLIENTS.map(
      ([id, label]) =>
        `<button type="button" class="dm-ui-seg-item${id === client ? " is-active" : ""}" data-client="${id}" aria-pressed="${
          id === client
        }">${label}</button>`,
    ).join("");
    return `
      <div class="dm-ui-agent-connect-setup">
        <div class="dm-ui-seg" role="group" aria-label="Agent program">${tabs}</div>
        ${
          setup
            ? `<div class="dm-ui-agent-connect-code">
                 <pre data-snippet>${escapeHtml(snippet(client, setup))}</pre>
                 <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-copy-snippet>${icon("copy", 13)}Copy</button>
               </div>`
            : ""
        }
      </div>`;
  };

  const adminSetup = (): Setup => {
    const name = cleanName(body.querySelector<HTMLInputElement>("[data-agent-name]")?.value ?? "");
    return { url: name ? `${url}?agent=${encodeURIComponent(name)}` : url, serverName: "decktron", token: null };
  };

  const render = () => {
    if (isAdmin) {
      const nameValue = body.querySelector<HTMLInputElement>("[data-agent-name]")?.value ?? "";
      body.innerHTML = `
        <p class="dm-ui-agent-connect-lead">
          Your agent connects over MCP with the server’s API token
          (<code>DECKTRON_API_TOKEN</code>) and can work on every deck. Everyone with a deck open sees live what it does.
        </p>
        <div class="dm-ui-field">
          <label class="dm-ui-label" for="dm-ui-agent-name">Agent name <span class="dm-ui-label-opt">Optional · tells several agents apart in the editor</span></label>
          <input class="dm-ui-input" id="dm-ui-agent-name" data-agent-name type="text" maxlength="40" placeholder="e.g. Tim’s Claude" autocomplete="off" value="${escapeHtml(
            nameValue,
          )}" />
        </div>
        ${setupBlock(adminSetup())}
        <p class="dm-ui-hint">Without a name the editor shows the program (“Claude Code”, “Codex”) or “AI Agent”.</p>
        <div class="dm-ui-info-banner dm-ui-agent-connect-note">
          <div class="dm-ui-banner-title">People you invite connect their own agent</div>
          They open this dialog from the deck (Share › Connect your AI agent) and create a personal token. Their agent
          opens only this deck, with their role, and shows up as “Name’s agent”. It stops working when you remove them.
        </div>`;
      return;
    }

    const roleText =
      role === "editor"
        ? "read and edit slides, change the deck design, upload images and comment"
        : "read the deck and add or answer comments, but not change slides";
    const connected = Boolean(status?.connected);
    body.innerHTML = `
      <p class="dm-ui-agent-connect-lead">
        Your agent works on <b>this deck only</b>, with your role: it can ${roleText}. Everyone with the deck open sees
        it as <b>${escapeHtml(agentLabel)}</b>. The token stops working when your invitation ends.
      </p>
      ${
        token
          ? `<div class="dm-ui-warn-banner">
               <div class="dm-ui-banner-title">Copy your token now. It is shown only once.</div>
               <div class="dm-ui-inline-field">
                 <input class="dm-ui-input dm-ui-mono" type="text" readonly aria-label="Agent token" value="${escapeHtml(token)}" data-token-out />
                 <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-copy-token>${icon("copy", 14)}Copy</button>
               </div>
             </div>
             ${setupBlock({ url, serverName: `decktron-${slug}`, token })}
             <p class="dm-ui-hint">Keep it private, like a password: whoever has it can act as you on this deck.</p>`
          : `<div class="dm-ui-agent-connect-status${connected ? " is-on" : ""}">
               <span class="dm-ui-agent-connect-dot" aria-hidden="true"></span>
               ${
                 status === null
                   ? "Checking…"
                   : connected
                     ? `Agent token created ${escapeHtml(formatRelativeTime(status.createdAt ?? ""))}`
                     : "No agent connected yet"
               }
             </div>
             ${connected ? `<p class="dm-ui-hint">A new token replaces the current one: an agent still using the old one is disconnected.</p>` : ""}`
      }
      <div class="dm-ui-agent-connect-actions">
        ${
          connected || token
            ? `<button type="button" class="dm-ui-btn dm-ui-btn--ghost dm-ui-btn--danger" data-revoke ${busy ? "disabled" : ""}>Disconnect agent</button>`
            : ""
        }
        <button type="button" class="dm-ui-btn${token ? "" : " dm-ui-btn--primary"}" data-create ${busy || status === null ? "disabled" : ""}>${
          connected || token ? "Create new token" : "Create agent token"
        }</button>
      </div>`;
  };

  body.addEventListener("input", (e) => {
    if (!(e.target as HTMLElement).matches("[data-agent-name]")) return;
    const pre = body.querySelector<HTMLElement>("[data-snippet]");
    if (pre) pre.textContent = snippet(client, adminSetup());
  });

  body.addEventListener("click", async (e) => {
    const target = e.target as HTMLElement;
    const tab = target.closest<HTMLElement>("[data-client]")?.dataset.client as Client | undefined;
    if (tab) {
      client = tab;
      render();
      return;
    }
    if (target.closest("[data-copy-snippet]")) {
      const text = body.querySelector<HTMLElement>("[data-snippet]")?.textContent ?? "";
      void copy(text, "Setup");
      return;
    }
    if (target.closest("[data-copy-token]") && token) {
      void copy(token, "Token");
      return;
    }
    if (target.closest("[data-create]") && !busy) {
      busy = true;
      render();
      try {
        const created = await createAgentToken(slug);
        token = created.token;
        status = { connected: true, createdAt: created.createdAt };
      } catch (err) {
        onNotify(err instanceof Error ? err.message : "Couldn’t create the token", "error");
      } finally {
        busy = false;
        render();
      }
      return;
    }
    if (target.closest("[data-revoke]") && !busy) {
      busy = true;
      render();
      try {
        await revokeAgentToken(slug);
        token = null;
        status = { connected: false, createdAt: null };
        onNotify("Your agent is disconnected", "info");
      } catch (err) {
        onNotify(err instanceof Error ? err.message : "Couldn’t disconnect the agent", "error");
      } finally {
        busy = false;
        render();
      }
    }
  });

  render();
  if (!isAdmin) {
    getAgentTokenStatus(slug)
      .then((s) => {
        status = s;
        render();
      })
      .catch((err) => {
        status = { connected: false, createdAt: null };
        render();
        onNotify(err instanceof Error ? err.message : "Couldn’t check your agent", "error");
      });
  }
  return close;
}
