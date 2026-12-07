<div align="center">

<img src="docs/logo.svg" alt="DeckMaster logo" width="88" height="88" />

# DeckMaster

**The AI-first, self-hosted HTML presentation studio.**

Draft modular `1920×1080` slides with coding agents over **MCP** or **CLI**, review with **Figma-style element pins**, edit live in the browser, and export to **HTML, PDF, or PowerPoint** — in a ~200 MB Node container with **zero headless Chromium**.

[![CI](https://github.com/Schereo/deckmaster/actions/workflows/ci.yml/badge.svg)](https://github.com/Schereo/deckmaster/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-ee7b4a.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-7dd3fc)](#connect-your-ai-agent-mcp--skill)
[![Zero Chromium](https://img.shields.io/badge/Docker-~200%20MB%20%C2%B7%20Zero%20Chromium-2496ED?logo=docker&logoColor=white)](#quickstart)

[Quickstart](#quickstart) · [How It Works](#the-ai--human-workflow) · [Features](#features) · [Compare](#how-deckmaster-compares) · [MCP & CLI](#connect-your-ai-agent-mcp--skill) · [Deployment](./DEPLOYMENT.md)

<br />

<img src="docs/screenshots/edit-studio.png" alt="DeckMaster Edit Studio showing slide filmstrip, live 1920x1080 canvas, animation replay, and inspector" width="960" />

</div>

---

## Why DeckMaster?

Most slide tools force an awkward trade-off: **code-based tools** (Slidev, Marp, Reveal.js) are great for Git and LLMs, but lack visual editing, collaborative review pins, and non-developer sharing. **SaaS slide tools** (Gamma, Pitch, Google Slides) look nice in the browser, but trap your content in closed formats that coding agents cannot cleanly diff, lint, or revise.

DeckMaster bridges both worlds in **one lightweight, dependency-minimal TypeScript app** (vanilla TypeScript frontend, 6 Node runtime dependencies, zero Chromium binary):

- **Every slide is a plain HTML fragment** (`slides/*.html`) on a fixed `1920×1080` canvas with layered `--dm-*` CSS tokens.
- **Agents and humans share one live workspace** — edits from MCP, CLI `push`, or browser co-editors sync immediately over Server-Sent Events (SSE).
- **Visual review pins speak code** — clicking any element in Comment Mode (`C`) captures its exact CSS selector, text snippet, coordinates, and computed styles so your AI agent fixes the exact node on the first try.

---

## The AI ↔ Human Workflow

```mermaid
flowchart LR
    A["Coding Agent<br/>(Claude Code, Codex, Cursor)"] -->|"Streamable HTTP /mcp<br/>or CLI push"| B["DeckMaster Server<br/>(slides/*.html + deck.json)"]
    B -->|"Live SSE sync"| C["Browser Studio & Presenter<br/>(Edit E · Review Pins C · Present)"]
    C -->|"Pinned CSS selector,<br/>styles & feedback"| A
    C -->|"Ship anywhere"| D["Live Web URL · ?print PDF<br/>Editable .pptx · Single-File HTML"]
```

<div align="center">

| Deck Library & Tag Filters | Live 1920×1080 Presenter |
| :---: | :---: |
| <img src="docs/screenshots/dashboard.png" alt="DeckMaster dashboard with theme previews, visibility badges, and tag filter chips" /> | <img src="docs/screenshots/presenter.png" alt="DeckMaster full-screen 1920x1080 presenter stage with floating controls" /> |

</div>

### Pin Visual Feedback Built for AI Agents

Press `C` on any slide and click directly on an element to leave a review pin. DeckMaster records the DOM selector, rendered text, computed styles, and slide coordinates — ready to copy as a structured prompt (`Copy prompt`) or pull directly via `list_comments` (MCP) / `deckmaster comments <slug>` (CLI).

<div align="center">
  <img src="docs/screenshots/review-comments.png" alt="Visual inline review comment popover showing pinned element CSS selector, review feedback, Copy prompt, and Resolve actions" width="880" />
</div>

---

## Features

- **Tiny Footprint, Zero Chromium Bloat** — Runs smoothly on a 512 MB VPS. Instead of bundling a 300+ MB headless browser on the server, DeckMaster delegates print-ready `1920×1080` PDF printing (`?print`) and editable PowerPoint export (`dom-to-pptx`) straight to the client browser.
- **Git-Friendly File-Per-Slide Storage** — Every deck lives in `data/decks/<slug>/` with `deck.json`, optional `theme.css`, individual `slides/*.html` fragments, `assets/`, and `comments.json`. Optional `GIT_AUTOCOMMIT` / `GIT_AUTOPUSH` versions every browser edit automatically.
- **Live Presenter + Browser Edit Studio** — Fixed `1920×1080` 16:9 stage scaled cleanly to any screen, Dark & Light UI themes (slides keep their own theme), inline editing (`E`), raw HTML inspection, grid overview (`G`), speaker notes (`N`/`S`), and interactive live-demo links (`D`).
- **Zero-JS Declarative Animation Engine** — Add `data-anim` (`fade-up`, `blur-in`, `clip-reveal`, `flip-in`, `pop`, SVG `draw`), `data-stagger`, `data-motion` (`float-slow`, `pulse-glow`, `shimmer`, `flow`), `data-count` KPI counters, and `data-step` click reveals directly in HTML. Preview with `▶ Replay` in Edit Studio while `?print`, PDF, PPTX, and `prefers-reduced-motion` stay cleanly at rest.
- **Multi-User Collaboration & Visibility** — Share decks as `public`, `unlisted` (via `shareToken`), or `private`. Invite per-deck **Editors** or **Reviewers** with bilingual **English / Deutsch** HTML emails (Resend or SMTP) and an always-ready Magic Link fallback (`?invite=<token>`). Live presence and `baseRevision` conflict detection (`409 SLIDE_CONFLICT`) protect concurrent edits.
- **Full-Parity MCP Server + CLI** — Every capability exposed over REST is available over Streamable HTTP `/mcp` and synchronized via `deckmaster push` / `pull`, paired with an authoring skill in [skills/deckmaster/SKILL.md](./skills/deckmaster/SKILL.md).
- **Multi-Format Import & Export** — Extract brand themes & media from existing `.pptx` decks (`import-pptx`), split legacy single-file HTML decks (`import-html`), and export self-contained single-file HTML (`export-html`), PDF (`?print`), or `.pptx`.
- **Dashboard Organization with Tags** — File decks under custom tags (e.g. `Work`, `Talk`, `Product`) with filter chips (`/?tag=Talk`), visible to signed-in admins only.
- **Optional Image Generation** — Built-in `generate_image` MCP tool / REST endpoint using a locked-down Codex CLI inside Docker (uses a ChatGPT subscription; opt out at build time with `--build-arg ENABLE_CODEX_IMAGE_GEN=false`).

---

## How DeckMaster Compares

| Capability | **DeckMaster** | **Presenton** | **Slidev / Marp / Reveal.js** | **Gamma / Pitch** |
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

## Quickstart

### Option 1: Docker Compose (Recommended — 30 Seconds)

```bash
git clone https://github.com/Schereo/deckmaster.git
cd deckmaster
cp .env.example .env
# Edit .env: set DECKMASTER_ADMIN_PASSWORD, DECKMASTER_API_TOKEN, and DECKMASTER_SESSION_SECRET

docker compose up -d --build
curl -fsS http://127.0.0.1:3000/api/health
```

Open **http://localhost:3000** — on first boot with an empty `./data` directory, DeckMaster automatically seeds its 3 built-in themes (`midnight-navy`, `editorial-light`, `minimal-mono`) and the interactive `welcome` deck.

> **Pure Node build without optional Codex image generation:**
> ```bash
> docker build --build-arg ENABLE_CODEX_IMAGE_GEN=false -t deckmaster .
> ```

For production VPS deployment with **Caddy, Nginx, Traefik, or Coolify**, TLS setup, backups, and automatic Git sync, see **[DEPLOYMENT.md](./DEPLOYMENT.md)**.

### Option 2: Local Development (Node.js 22+)

```bash
git clone https://github.com/Schereo/deckmaster.git
cd deckmaster
cp .env.example .env

# Install dependencies without downloading headless Chromium
PUPPETEER_SKIP_DOWNLOAD=true npm ci

# Run the Hono API server (http://127.0.0.1:3000) and Vite client (http://localhost:5173)
npm run dev:server
npm run dev:client
```

Build, typecheck, and run tests:

```bash
npm run typecheck
npm run build
npm test
npm start
```

---

## Connect Your AI Agent (MCP + Skill)

### 1. Add the Streamable HTTP MCP Server

Point any HTTP-capable MCP client (Claude Code, Codex, Cursor, etc.) to `/mcp` with your `DECKMASTER_API_TOKEN`:

```json
{
  "mcpServers": {
    "deckmaster": {
      "type": "http",
      "url": "https://slides.example.com/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_DECKMASTER_API_TOKEN"
      }
    }
  }
}
```

### 2. Install the Authoring Skill (Recommended)

Copy [skills/deckmaster/SKILL.md](./skills/deckmaster/SKILL.md) into your agent's skills directory so it follows the `1920×1080` safe zone, `--dm-*` design tokens, declarative animation grammar, and review-comment loop:

```bash
mkdir -p ~/.claude/skills/deckmaster
cp skills/deckmaster/SKILL.md ~/.claude/skills/deckmaster/SKILL.md
```

### 3. Or Sync Locally via CLI

```bash
# Store DECKMASTER_REMOTE_URL and DECKMASTER_API_TOKEN safely in .env (chmod 600)
./scripts/set-api-key.sh

npm run cli -- pull my-deck       # Pull slides, assets, edits & review comments
npm run cli -- comments my-deck   # Print open visual pins as structured Markdown
npm run cli -- check my-deck      # Validate manifest, HTML, assets & word budget
npm run cli -- push my-deck       # Push updated deck back to the server
```

---

## Reference

<details>
<summary><strong>MCP Tools &amp; REST API Parity</strong> (all backed by <code>src/server/operations.ts</code>)</summary>

<br />

| Capability | REST API | MCP Tool |
| --- | --- | --- |
| Themes | `GET /api/themes`, `GET/PUT/DELETE /api/themes/:name` | `list_themes`, `get_theme`, `upsert_theme`, `delete_theme` |
| Import `.pptx` theme | `POST /api/import/pptx-theme` (multipart `file`, `name`, `label`) | `import_pptx_theme` (base64) |
| Decks | `GET/POST /api/decks`, `GET/PATCH/DELETE /api/decks/:slug`, `POST …/duplicate` | `list_decks`, `create_deck`, `get_deck`, `update_deck_meta`, `delete_deck`, `duplicate_deck` |
| Import standalone HTML | `POST /api/import/html` (JSON `slug`, `html`) | `import_html_deck` |
| Slides | `POST …/slides`, `GET/PUT/DELETE …/slides/:id`, `PUT …/slides/reorder` | `create_slide`, `get_slide`, `upsert_slide`, `delete_slide`, `reorder_slides` |
| Review comments | `GET/POST …/comments` (`?format=markdown`), `PATCH/DELETE …/comments/:id` | `list_comments`, `add_comment`, `update_comment`, `resolve_comment`, `delete_comment` |
| Assets | `GET/POST …/assets`, `DELETE …/assets/:filename`, `GET /decks/:slug/assets/:filename` | `list_assets`, `upload_asset`, `get_asset`, `delete_asset` |
| Generate images *(optional)* | `POST …/assets/generate`, `GET /api/image-generation/status` | `generate_image` |
| Improve wording *(optional)* | `POST …/wording`, `POST /api/wording`, `GET /api/codex/status` | `improve_wording` |
| Validate deck *(incl. design lint)* | `GET …/check` | `check_deck` |
| Export single-file HTML | `GET …/export/html` | `export_html` |
| Sync bundle | `GET …/sync/bundle`, `POST …/sync/import` | `export_deck_bundle`, `import_deck_bundle` |

*PDF (`?print`) and PowerPoint (`.pptx`) export render inside the browser studio and are not run headlessly on the server. `generate_image` and `improve_wording` optionally run the bundled Codex CLI under a server ChatGPT login; see [DEPLOYMENT.md, step 5d](./DEPLOYMENT.md#5d-image-generation-over-a-chatgpt-subscription-optional).*

</details>

<details>
<summary><strong>Local CLI Commands</strong> (<code>npm run cli -- &lt;command&gt;</code> or <code>deckmaster &lt;command&gt;</code>)</summary>

<br />

| Command | Description |
| --- | --- |
| `new` | Scaffold a new deck under `DATA_DIR/decks/<slug>` (`--tags work,talk` assigns dashboard tags) |
| `list` | List local decks with slide counts and open comment counts |
| `check` | Validate manifest, slide HTML fragments, script bans, word density, and asset references |
| `import-pptx` | Extract OOXML theme tokens, fonts, slides, and media assets from a `.pptx` file |
| `import-html` | Convert a standalone single-file HTML deck into DeckMaster's file-per-slide layout |
| `export-html` | Bundle a self-contained single-file HTML presentation with base64-embedded assets |
| `comments` | Print open inline review comments as structured Markdown for AI agents |
| `push` | Push a local deck bundle to `DECKMASTER_REMOTE_URL` using `DECKMASTER_API_TOKEN` |
| `pull` | Pull a remote deck bundle (slides, assets, edits, comments) into local `DATA_DIR` |

</details>

<details>
<summary><strong>Presenter Keyboard Shortcuts &amp; URL Modes</strong></summary>

<br />

| Key / Query | Action |
| --- | --- |
| `→` / `Space` *(also `PageDown` / `Enter`)* | Next slide (or next `data-step` reveal) |
| `←` *(also `PageUp` / `Backspace`)* | Previous slide |
| `Home` / `End` | Jump to first / last slide |
| `N` / `S` | Toggle speaker notes overlay / speaker view |
| `F` | Toggle fullscreen |
| `G` | Toggle slide grid overview |
| `D` | Open current slide's live demo URL |
| `E` | Toggle visual Edit Studio *(admin or invited Editor)* |
| `C` | Toggle inline review comment pinning *(admin, Editor, or Reviewer)* |
| `?all` | Render all slides stacked vertically in a scrollable document |
| `?print` | Render print layout (`1920×1080` `@page`) and open browser Print / Save as PDF |
| `/?tag=<Tag>` | Open dashboard pre-filtered to a tag *(signed-in admins only)* |

</details>

<details>
<summary><strong>Architecture &amp; Directory Structure</strong></summary>

<br />

```text
deckmaster/
├── src/
│   ├── client/        # Vanilla TypeScript + Vite web app: library, presenter, studio, pins, PPTX export
│   ├── server/        # Hono Node.js server: REST API, auth, store, Streamable HTTP /mcp, SSE collab, git sync
│   ├── shared/        # Zod schemas and shared utilities
│   └── cli/           # Local CLI (`deckmaster` / `npm run cli`)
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
│   └── deckmaster/
│       └── SKILL.md   # Authoring & review playbook for AI coding agents
├── docs/              # Brand mark and screenshots
├── Dockerfile
├── docker-compose.yml
└── DEPLOYMENT.md      # VPS, TLS proxy (Caddy/Nginx/Traefik), Coolify, backups & agent setup
```

</details>

---

## Security & Visibility

- **Sandboxed Slides:** Every slide renders inside an `<iframe sandbox="allow-same-origin">` so authored HTML/CSS cannot execute scripts (`<script>`, inline handlers, `javascript:` URLs) or leak styles into the app shell. Uploaded assets and HTML exports are served with `Content-Security-Policy: sandbox`.
- **Deck Visibility:** `public` (listed & readable by anyone), `unlisted` (accessible only via its unique `shareToken`), or `private` (accessible only to signed-in admins, invited collaborators, or Bearer token holders). Tags and `shareToken` are never leaked to non-admins.
- **Authentication:** Browser admin sessions use HMAC-SHA256 signed `HttpOnly` cookies (`DECKMASTER_SESSION_SECRET`); remote automation (`/mcp`, CLI `push`/`pull`, REST writes) uses Bearer tokens (`DECKMASTER_API_TOKEN`); collaborators authenticate via revocable per-deck invite tokens.
- **Hardening:** Strict path confinement, PPTX zip-bomb unpack limits, request body caps, and sandboxed per-run temp environments for optional Codex tooling.

To report a security issue privately, see **[SECURITY.md](./SECURITY.md)**.

---

## Contributing & License

Contributions, bug reports, themes, and pull requests are welcome! Read **[CONTRIBUTING.md](./CONTRIBUTING.md)** to get started.

DeckMaster is open-source software licensed under the **[MIT License](./LICENSE)**.
