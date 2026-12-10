import type { DeckAccessRole, PublicAdminAgentToken } from "../shared/schema.js";
import { escapeHtml } from "../shared/utils.js";
import {
  createAdminAgentToken,
  createAgentToken,
  formatRelativeTime,
  getAgentTokenStatus,
  listAdminAgentTokens,
  revokeAdminAgentToken,
  revokeAgentToken,
} from "./api.js";
import { icon } from "./ui/icons.js";
import { enhanceModal } from "./ui/modal.js";
import type { Notify } from "./ui/notify.js";

/**
 * "Connect your AI agent": a token and a ready setup for Claude Code, Codex
 * or any other MCP client.
 * - The admin creates a token per agent. It works like the admin on every
 *   deck and shows the agent under the name given here. The server's API
 *   token is never shown in the browser: it cannot be revoked without a
 *   redeploy, so a stolen session must not be able to read it.
 * - An invited person creates their own agent token. It opens only this
 *   deck, with their role, and their agent shows as "<Name>'s agent".
 * Every token is shown once; only its hash stays on the server.
 */

type Client = "claude" | "codex" | "json";

const CLIENTS: Array<[Client, string]> = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["json", "Other (JSON)"],
];

interface Setup {
  url: string;
  serverName: string;
  token: string;
}

function snippet(client: Client, s: Setup): string {
  const envVar = "DECKTRON_AGENT_TOKEN";
  if (client === "claude") {
    return [
      `claude mcp add --transport http ${s.serverName} "${s.url}"`,
      `  --header "Authorization: Bearer ${s.token}"`,
    ].join(" \\\n");
  }
  if (client === "codex") {
    return [
      `# In your shell profile: export ${envVar}="${s.token}"`,
      "",
      "# ~/.codex/config.toml",
      `[mcp_servers.${s.serverName.replace(/-/g, "_")}]`,
      `url = "${s.url}"`,
      `bearer_token_env_var = "${envVar}"`,
    ].join("\n");
  }
  const headers = { Authorization: `Bearer ${s.token}` };
  return JSON.stringify({ mcpServers: { [s.serverName]: { type: "http", url: s.url, headers } } }, null, 2);
}

export function openAgentConnectModal(params: {
  slug: string;
  deckTitle: string;
  role: DeckAccessRole;
  /** The invited person's name, for "<Name>'s agent". */
  personName?: string;
  onNotify: Notify;
}): () => void {
  const { slug, deckTitle, role, onNotify } = params;
  const isAdmin = role === "admin";
  const url = `${window.location.origin}/mcp`;
  const agentLabel = `${params.personName?.trim() || "Your name"}’s agent`;

  let client: Client = "claude";
  /** The token just created, shown until the dialog closes or another is made. */
  let token: string | null = null;
  let tokenName = "";
  /** Invited person: whether they have a token. */
  let status: { connected: boolean; createdAt: string | null } | null = null;
  /** Admin: their agent tokens. */
  let adminTokens: PublicAdminAgentToken[] | null = null;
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

  const setupBlock = (setup: Setup): string => {
    const tabs = CLIENTS.map(
      ([id, label]) =>
        `<button type="button" class="dm-ui-seg-item${id === client ? " is-active" : ""}" data-client="${id}" aria-pressed="${
          id === client
        }">${label}</button>`,
    ).join("");
    return `
      <div class="dm-ui-agent-connect-setup">
        <div class="dm-ui-seg" role="group" aria-label="Agent program">${tabs}</div>
        <div class="dm-ui-agent-connect-code">
          <pre data-snippet>${escapeHtml(snippet(client, setup))}</pre>
          <button type="button" class="dm-ui-btn dm-ui-btn--sm" data-copy-snippet>${icon("copy", 13)}Copy</button>
        </div>
      </div>`;
  };

  /** The new token, to copy now, and the setup with it filled in. */
  const tokenBlock = (serverName: string, warning: string): string =>
    token
      ? `<div class="dm-ui-warn-banner">
           <div class="dm-ui-banner-title">Copy your token now. It is shown only once.</div>
           <div class="dm-ui-inline-field">
             <input class="dm-ui-input dm-ui-mono" type="text" readonly aria-label="Agent token" value="${escapeHtml(token)}" data-token-out />
             <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-copy-token>${icon("copy", 14)}Copy</button>
           </div>
         </div>
         ${setupBlock({ url, serverName, token })}
         <p class="dm-ui-hint">${warning}</p>`
      : "";

  const renderAdmin = () => {
    const input = body.querySelector<HTMLInputElement>("[data-agent-name]");
    const nameValue = input?.value ?? "";
    // The token list loads while you may already be typing the name.
    const typing = input !== null && document.activeElement === input;
    const list =
      adminTokens === null
        ? `<p class="dm-ui-hint">Loading…</p>`
        : adminTokens.length === 0
          ? `<p class="dm-ui-hint">No agent tokens yet.</p>`
          : adminTokens
              .slice()
              .reverse()
              .map(
                (t) => `
                  <div class="dm-ui-agent-token-row">
                    <span class="dm-ui-agent-token-name">${escapeHtml(t.name || "Unnamed agent")}</span>
                    <span class="dm-ui-agent-token-date">created ${escapeHtml(formatRelativeTime(t.createdAt))}</span>
                    <button type="button" class="dm-ui-btn dm-ui-btn--sm dm-ui-btn--ghost dm-ui-btn--danger" data-revoke-admin="${escapeHtml(
                      t.id,
                    )}" ${busy ? "disabled" : ""}>Revoke</button>
                  </div>`,
              )
              .join("");
    body.innerHTML = `
      <p class="dm-ui-agent-connect-lead">
        Create a token for your agent. With it the agent can work on <b>every deck</b>, like you, and shows up under the
        name you give it. Everyone with a deck open sees live what it does.
      </p>
      ${
        token
          ? `${tokenBlock(
              "decktron",
              `Keep it private, like a password: whoever has it can change every deck. Revoke it below when ${escapeHtml(
                tokenName || "the agent",
              )} no longer needs it.`,
            )}
             <div class="dm-ui-agent-connect-actions">
               <button type="button" class="dm-ui-btn" data-new-token>Create another token</button>
             </div>`
          : `<div class="dm-ui-field">
               <label class="dm-ui-label" for="dm-ui-agent-name">Agent name <span class="dm-ui-label-opt">Shown in the editor, tells several agents apart</span></label>
               <div class="dm-ui-inline-field">
                 <input class="dm-ui-input" id="dm-ui-agent-name" data-agent-name type="text" maxlength="40" placeholder="e.g. Tim’s Claude" autocomplete="off" value="${escapeHtml(
                   nameValue,
                 )}" />
                 <button type="button" class="dm-ui-btn dm-ui-btn--primary" data-create ${busy ? "disabled" : ""}>Create token</button>
               </div>
             </div>`
      }
      <div class="dm-ui-agent-connect-tokens">
        <div class="dm-ui-section-title">Your agent tokens</div>
        ${list}
      </div>
      <p class="dm-ui-hint">
        The server’s API token (<code>DECKTRON_API_TOKEN</code>) works as well; agents on it name themselves with
        <code>?agent=&lt;name&gt;</code> on the URL.
      </p>
      <div class="dm-ui-info-banner dm-ui-agent-connect-note">
        <div class="dm-ui-banner-title">People you invite connect their own agent</div>
        They open this dialog from the deck (Share › Connect your AI agent) and create a personal token. Their agent
        opens only this deck, with their role, and shows up as “Name’s agent”. It stops working when you remove them.
      </div>`;
    if (typing) {
      const next = body.querySelector<HTMLInputElement>("[data-agent-name]");
      next?.focus();
      next?.setSelectionRange(next.value.length, next.value.length);
    }
  };

  const renderInvitee = () => {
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
          ? tokenBlock(`decktron-${slug}`, "Keep it private, like a password: whoever has it can act as you on this deck.")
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

  const render = () => (isAdmin ? renderAdmin() : renderInvitee());

  const run = async (work: () => Promise<void>, failure: string) => {
    if (busy) return;
    busy = true;
    render();
    try {
      await work();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : failure, "error");
    } finally {
      busy = false;
      render();
    }
  };

  const create = () =>
    run(async () => {
      if (isAdmin) {
        const name = body.querySelector<HTMLInputElement>("[data-agent-name]")?.value.trim() ?? "";
        const created = await createAdminAgentToken(name);
        token = created.token;
        tokenName = created.agentToken.name;
        adminTokens = [...(adminTokens ?? []), created.agentToken];
      } else {
        const created = await createAgentToken(slug);
        token = created.token;
        status = { connected: true, createdAt: created.createdAt };
      }
    }, "Couldn’t create the token");

  body.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target as HTMLElement).matches("[data-agent-name]")) {
      e.preventDefault();
      void create();
    }
  });

  body.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const tab = target.closest<HTMLElement>("[data-client]")?.dataset.client as Client | undefined;
    if (tab) {
      client = tab;
      render();
      return;
    }
    if (target.closest("[data-copy-snippet]")) {
      void copy(body.querySelector<HTMLElement>("[data-snippet]")?.textContent ?? "", "Setup");
      return;
    }
    if (target.closest("[data-copy-token]") && token) {
      void copy(token, "Token");
      return;
    }
    if (target.closest("[data-create]")) {
      void create();
      return;
    }
    if (target.closest("[data-new-token]")) {
      token = null;
      tokenName = "";
      render();
      body.querySelector<HTMLInputElement>("[data-agent-name]")?.focus();
      return;
    }
    const revokeId = target.closest<HTMLElement>("[data-revoke-admin]")?.dataset.revokeAdmin;
    if (revokeId) {
      const name = adminTokens?.find((t) => t.id === revokeId)?.name || "The agent";
      void run(async () => {
        await revokeAdminAgentToken(revokeId);
        adminTokens = (adminTokens ?? []).filter((t) => t.id !== revokeId);
        onNotify(`${name} can no longer connect`, "info");
      }, "Couldn’t revoke the token");
      return;
    }
    if (target.closest("[data-revoke]")) {
      void run(async () => {
        await revokeAgentToken(slug);
        token = null;
        status = { connected: false, createdAt: null };
        onNotify("Your agent is disconnected", "info");
      }, "Couldn’t disconnect the agent");
    }
  });

  render();
  if (isAdmin) {
    listAdminAgentTokens()
      .then((res) => {
        adminTokens = res.tokens;
        render();
      })
      .catch((err) => {
        adminTokens = [];
        render();
        onNotify(err instanceof Error ? err.message : "Couldn’t load your agent tokens", "error");
      });
    window.setTimeout(() => body.querySelector<HTMLInputElement>("[data-agent-name]")?.focus(), 0);
  } else {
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
