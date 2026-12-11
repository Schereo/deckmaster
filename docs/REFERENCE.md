# Decktron Reference

Complete reference for Decktron's MCP tools, REST API, local CLI, presenter keyboard shortcuts, file format, security model, and comparison against other presentation tools.

---

## MCP Tools & REST API Parity

Decktron serves a **Streamable HTTP MCP server** at `/mcp` authenticated with `Authorization: Bearer <DECKTRON_API_TOKEN>` (legacy `DECKMASTER_API_TOKEN` is also supported). The REST API and MCP tools share `src/server/operations.ts`:

| Capability | REST API | MCP Tool |
| --- | --- | --- |
| Themes | `GET /api/themes`, `GET/PUT/DELETE /api/themes/:name` | `list_themes`, `get_theme`, `upsert_theme`, `delete_theme` |
| Import `.pptx` theme | `POST /api/import/pptx-theme` (multipart `file`, `name`, `label`) | `import_pptx_theme` (base64) |
| Decks | `GET/POST /api/decks`, `GET/PATCH/DELETE /api/decks/:slug`, `POST …/duplicate` | `list_decks`, `create_deck`, `get_deck`, `update_deck_meta`, `delete_deck`, `duplicate_deck` |
| Import standalone HTML | `POST /api/import/html` (JSON `slug`, `html`) | `import_html_deck` |
| Slides | `POST …/slides`, `GET/PUT/DELETE …/slides/:id`, `PUT …/slides/reorder` | `create_slide`, `get_slide`, `upsert_slide`, `delete_slide`, `reorder_slides` |
| Template library | Editor: **Add slide** | `list_templates`, `get_template`, `render_template`, `create_slide` with `template` + `fill` |
| Review comments | `GET/POST …/comments` (`?format=markdown`), `PATCH/DELETE …/comments/:id` | `list_comments`, `add_comment`, `update_comment`, `resolve_comment`, `delete_comment` |
| Assets | `GET/POST …/assets`, `DELETE …/assets/:filename`, `GET /decks/:slug/assets/:filename` | `list_assets`, `upload_asset`, `get_asset`, `delete_asset` |
| Generate images *(optional)* | `POST …/assets/generate`, `GET /api/image-generation/status` | `generate_image` |
| Improve wording *(optional)* | `POST …/wording`, `POST /api/wording`, `GET /api/codex/status` | `improve_wording` |
| Validate deck *(incl. design lint)* | `GET …/check` | `check_deck` |
| Export single-file HTML | `GET …/export/html` (`?variant=share` for the share version) | `export_html` (`variant: "share"`) |
| Sync bundle | `GET …/sync/bundle`, `POST …/sync/import` | `export_deck_bundle`, `import_deck_bundle` |

### Several agents, and agents of invited people

- **Names and colors:** every agent shows in the editor with a name, color and avatar of its own. It names itself with `?agent=<name>` on the MCP URL (URL-encoded, any language) or an `X-Decktron-Agent` header (Latin-1 or UTF-8 bytes); otherwise the client is read from the `User-Agent` (Claude Code, Codex, Cursor, …), falling back to “AI Agent”. Names are cut to 40 printable characters. Agents with the same name are kept apart by a hash of where their requests come from, keyed with a secret that never leaves the server process, so no address reaches other people. The editor's agent bar has a row per agent, labels on the canvas and entries in **Changes** say whose change it is. **Follow agent** shows each slide your own agents change, only while the tab is in front; an agent of someone else is followed only when you pick **Follow** on its row, and **Follow only** picks one of several own agents.
- **The admin's agent tokens:** **Share › Connect your AI agent** creates a token per agent (`POST /api/agent-tokens` with `{ "name" }`, list with `GET`, revoke with `DELETE /api/agent-tokens/:id`, admin only). The token (`dm_adm.…`) is shown once, only its hash is stored in `agent-tokens.json` in the data directory, and it gives the same MCP access as the API token. The agent shows under the token's name, whatever it sends. It is accepted on `/mcp` only, never by the REST API, so it cannot make more tokens. The API token itself is never shown in the browser: it can only be changed with a redeploy, so a stolen session must not be able to read it.
- **Personal agent tokens:** an invited editor or reviewer opens **Share › Connect your AI agent** and creates a token (`POST /api/decks/:slug/agent-token`; `GET` shows whether one exists, `DELETE` removes it). The token is shown once, only its hash is stored, and a new one replaces the old. It is accepted on `/mcp` only, never by the REST API. The agent:
  - opens only that deck: `list_decks` lists just it, and a call with any other `slug` is refused;
  - gets only the tools of the person's role (checked on every call, so a role change applies at once). Reviewers get `list_themes`, `get_theme`, `list_decks`, `get_deck`, `get_slide`, the comment tools, `list_assets`, `get_asset`, `check_deck` and `export_html`. Editors also get `create_slide`, `upsert_slide`, `delete_slide`, `reorder_slides`, `update_deck_meta` (no visibility, share link or tags), `upload_asset` and the template tools (`list_templates`, `get_template`, `render_template`). Everything else, including `generate_image`, `improve_wording` and `delete_asset`, is not offered;
  - comments as the person (their name and id, whatever `author` it sends) and follows the browser rules: only the author rewords a comment, and reviewers delete only their own;
  - is shown as “<Name>'s agent” in the person's color, whatever name it sends;
  - stops working when the admin removes the person (its presence goes too), when the invitation expires, or with **Disconnect agent** (person: `DELETE /api/decks/:slug/agent-token`; admin: `DELETE /api/decks/:slug/collaborators/:id/agent-token`).

*PDF and PowerPoint (`.pptx`) export render inside the browser studio and are not run headlessly. **Export → PDF** downloads a 16:9 file without margins (one image per slide at 3840×2160, links stay clickable); **Export → Print layout** (`?print`) opens the browser's print dialog for a PDF with selectable text.* `generate_image` and `improve_wording` optionally use the bundled Codex CLI under a server ChatGPT login; see [DEPLOYMENT.md, step 5d](../DEPLOYMENT.md#5d-image-generation-over-a-chatgpt-subscription-optional).*

---

## Local CLI Commands

Run with `npm run cli -- <command>` during development, or `decktron <command>` after `npm run build && npm link`:

| Command | Description |
| --- | --- |
| `new` | Scaffold a new deck under `DATA_DIR/decks/<slug>` (`--tags work,talk` assigns dashboard tags) |
| `list` | List local decks with slide counts and open comment counts |
| `check` | Validate manifest, slide HTML fragments, script bans, design lint, word density, and asset references |
| `import-pptx` | Extract OOXML theme tokens, fonts, slides, and media assets from a `.pptx` file |
| `import-html` | Convert a standalone single-file HTML deck into Decktron's file-per-slide layout |
| `export-html` | Bundle a self-contained single-file HTML presentation with base64-embedded assets (`--share` for the share version) |
| `comments` | Print open inline review comments as structured Markdown for AI agents |
| `push` | Push a local deck bundle to `DECKTRON_REMOTE_URL` using `DECKTRON_API_TOKEN` |
| `pull` | Pull a remote deck bundle (slides, assets, edits, comments) into local `DATA_DIR` |

Example remote sync workflow:

```bash
./scripts/set-api-key.sh          # Stores DECKTRON_REMOTE_URL & DECKTRON_API_TOKEN in .env (chmod 600)
npm run cli -- pull my-deck
npm run cli -- comments my-deck
npm run cli -- check my-deck
npm run cli -- push my-deck
```

---

## Presenter Keyboard Shortcuts & URL Modes

| Key / Query | Action |
| --- | --- |
| `→` / `Space` *(also `PageDown` / `Enter`)* | Next slide (or next `data-step` reveal) |
| `←` *(also `PageUp` / `Backspace`)* | Previous slide |
| `Home` / `End` | Jump to first / last slide |
| `P` | Presenter view: this window shows the notes large, the slide small (with the laser pointer), the next slide, a timer and the clock; the slides alone open in a second window for the projector. Both windows stay in step click by click, and either can drive (a clicker sends its keys to the focused one). Drag the divider between notes and slides to make the slides larger or smaller (arrow keys on the divider work too, double-click resets; the width is remembered). **End** closes the audience window |
| `L` | Laser pointer: a red dot over the slide; in the presenter view, point at the small slide and the audience sees it |
| `B` / `.` | Black screen for the audience (`Esc` or `B` again ends it) |
| `N` | Toggle the speaker notes overlay (single screen) |
| `S` | Set the demo base URL |
| `F` | Toggle fullscreen |
| `G` | Toggle slide grid overview |
| `D` | Open current slide's live demo URL |
| `E` | Toggle visual Edit Studio *(admin or invited Editor)* |
| `C` | Toggle inline review comment pinning *(admin, Editor, or Reviewer)* |
| `?all` | Render all slides stacked vertically in a scrollable document |
| `?print` | Render print layout (`1920×1080` `@page`) and open browser Print / Save as PDF |
| `?variant=share` | Read-only share version without private content and speaker notes (combine with `?print` / `?all`) |
| `?presenter=<id>` / `?audience=<id>` | The two windows of a presentation, set by `P`; a reload of either window rejoins it |
| `/?tag=<Tag>` | Open dashboard pre-filtered to a tag *(signed-in admins only)* |

---

## Architecture & Directory Structure

```text
decktron/
├── src/
│   ├── client/        # Vanilla TypeScript + Vite web app: library, presenter, studio, pins, PPTX export
│   ├── server/        # Hono Node.js server: REST API, auth, store, Streamable HTTP /mcp, SSE collab, git sync
│   ├── shared/        # Zod schemas, design lint, shared utilities
│   └── cli/           # Local CLI (`decktron` / `npm run cli`)
├── data/              # Runtime decks & themes (copied to /app/seed-data in Docker)
│   ├── themes/        # Built-in themes: midnight-navy, editorial-light, minimal-mono
│   └── decks/
│       └── <slug>/
│           ├── deck.json      # Deck manifest (metadata, theme, tokens, tags, slide order)
│           ├── theme.css      # Optional deck-specific CSS overrides
│           ├── comments.json  # Visual inline review pins
│           ├── slides/        # One HTML fragment per slide (01-title.html, ...)
│           └── assets/        # Local images, SVGs, videos
├── skills/
│   └── decktron/
│       └── SKILL.md   # Authoring & review playbook for AI coding agents
├── Dockerfile
├── docker-compose.yml
└── DEPLOYMENT.md
```

---

## How Decktron Compares

| Capability | **Decktron** | **Presenton** | **Slidev / Marp / Reveal.js** | **Gamma / Pitch** |
| --- | :---: | :---: | :---: | :---: |
| Open Source & Self-Hosted | MIT | Apache 2.0 | MIT | Closed SaaS |
| Git-Friendly File-Per-Slide HTML | Yes | Templates only | Yes (Markdown/HTML) | No |
| Remote MCP Server + CLI Sync | Yes (full parity) | MCP generator | Third-party / manual | No |
| Visual Browser Edit Studio | Yes | Yes | Limited / code-first | Yes |
| Element-Pinned Comments for AI Agents | Yes (CSS selector + styles) | Outline chat | No | Human comments only |
| Live Multi-User Collab & Magic Links | Yes (SSE + roles) | Workspaces | No | Yes |
| Zero Server-Side Chromium | Yes (~200 MB) | Heavy stack | Usually needs Playwright | Cloud |
| HTML / PDF / Editable PPTX Export | Yes | PDF / PPTX | PDF / PPTX (via CLI) | PDF / PPTX |

---

## Security & Visibility Model

- **Sandboxed Slides:** Every slide renders inside an `<iframe sandbox="allow-same-origin">` so authored HTML/CSS cannot execute scripts or leak styles into the app shell. Uploaded assets and HTML exports are served with `Content-Security-Policy: sandbox`.
- **Deck Visibility:** `public` (listed & readable by anyone), `unlisted` (accessible only via `shareToken`), or `private` (accessible only to admins, invited collaborators, or Bearer API token holders). Tags and `shareToken` are stripped from non-admin payloads.
- **Presence:** besides name, role, slide and mode, each heartbeat (`POST /api/decks/:slug/collab/presence`) reports how long ago the person last used the tab (`idleMs`, stored as `lastActiveAt` in whole seconds of server time) and whether the tab is in the background (`hidden`). A tab in front leaves the list after 45 s without a heartbeat, a background tab after 150 s (browsers slow its timers), a closed tab at once. Presence events carry the server's clock (`now`), so viewers show “last active 12 min ago” right even when their own clock is off.
- **Authentication:** Admin sessions use HMAC-SHA256 signed `HttpOnly` cookies (`DECKTRON_SESSION_SECRET`); remote automation uses Bearer tokens (`DECKTRON_API_TOKEN`); collaborators use revocable per-deck Magic Links (`?invite=<token>`), and their AI agents personal per-deck MCP tokens limited to their role (see [Several agents](#several-agents-and-agents-of-invited-people)). Legacy `DECKMASTER_*` variable names are also accepted as fallbacks.

See **[SECURITY.md](../SECURITY.md)** for full details and vulnerability reporting.

### Share Version (no personal data)

Live presentations can show names, faces and chats; a deck that leaves the room should not. Mark slide HTML once and Decktron serves two versions:

| Attribute | Live deck | Share version |
| --- | --- | --- |
| `data-private` | shown | element removed with everything inside; a slide that ends up empty is left out |
| `data-share-only` | hidden | shown, e.g. a neutral caption instead of a name |
| `data-share-src="assets/x-blurred.png"` | original `src` | replaces `src`, e.g. a screenshot with faces blurred |

The share version also drops the author, speaker notes, review comments and HTML comments. Anonymous viewers (public decks and `unlisted` share links) always get it; in a deck that uses these attributes they can fetch only the assets the share version shows. Admins and collaborators see the full deck and open the share version with **Export → Share version** (`?variant=share`, read-only), `GET /api/decks/:slug/export/html?variant=share`, `decktron export-html <slug> --share`, or MCP `export_html` with `variant: "share"`.

Slides are parsed with [parse5](https://github.com/inikulin/parse5), which follows the HTML standard, exactly as the browser builds them; private elements are removed from that tree and the tree is serialized, so nothing the browser would have put inside them survives. A slide is cut off at `<noscript>`, whose content parses differently with and without scripts.
