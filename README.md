# DeckMaster

**AI-first HTML presentation engine** with live web presenting, manual browser editing, visual inline review comments, Streamable HTTP MCP + CLI workflows, and HTML/PDF/PPTX export.

Built for [Schereo/deckmaster](https://github.com/Schereo/deckmaster).

---

## Why DeckMaster?

- **Lightweight (~150–250 MB Node Container, Zero Chromium Bloat)**: Runs cleanly on a 512 MB VPS. Unlike server-side Puppeteer renderers that ship a 300+ MB browser binary, DeckMaster uses `PUPPETEER_SKIP_DOWNLOAD=true` on install and delegates PDF printing and PPTX export (`dom-to-pptx`) to the client browser.
- **Git-Friendly File-Per-Slide Format**: Every deck lives under `data/decks/<slug>/` with one HTML fragment per slide (`slides/*.html`), a JSON manifest, optional CSS overrides, local assets, and JSON review comments.
- **Live Web Presenter + Manual Browser Editing**: Fixed 1920×1080 16:9 stage scaled smoothly to any viewport, Dark & Light UI themes (slides keep their own theme), inline browser editing (`E`), grid overview (`G`), speaker notes (`N`/`S`), and live demo links (`D`).
- **Visual Inline Review Comments (`C`)**: Click anywhere on a slide in the browser to leave pinned feedback. DeckMaster records coordinates, CSS selectors, text snippets, and computed styles so AI agents can pinpoint and fix exact elements.
- **MCP Server + CLI Sync for AI Agents**: Connect remote coding agents directly over Streamable HTTP (`/mcp`) or sync locally with `deckmaster push` / `deckmaster pull`.
- **Multi-Format Export**: Export single-file self-contained HTML (`export-html`), print-ready 1920×1080 PDF (`?print`), or `.pptx` directly from the browser.

---

## Architecture & Directory Structure

```text
deckmaster/
├── src/
│   ├── client/        # Vite web app: library, presenter, manual editor, comments, PPTX export
│   ├── server/        # Hono Node.js server: REST API, auth, store, Streamable HTTP /mcp, git sync
│   ├── shared/        # Zod schemas, standalone HTML builder, shared utilities
│   └── cli/           # Local CLI (`deckmaster` / `npm run cli`)
├── data/              # Mutable runtime data (copied to /app/seed-data in Docker)
│   ├── themes/        # Built-in themes (`midnight-navy`, `editorial-light`, `minimal-mono`)
│   │   └── <theme>/
│   │       ├── theme.json
│   │       └── theme.css
│   └── decks/
│       └── <slug>/    # Deck directory (e.g. `welcome`)
│           ├── deck.json      # Deck manifest (metadata, theme, tokens, slide order)
│           ├── theme.css      # Optional deck-specific CSS overrides
│           ├── comments.json  # Visual inline review comments
│           ├── slides/
│           │   ├── 01-title.html
│           │   └── ...
│           └── assets/
│               └── ...
├── skills/
│   └── deckmaster/
│       └── SKILL.md   # Agent authoring & review playbook
├── Dockerfile
├── docker-compose.yml
├── DEPLOYMENT.md      # Remote VPS + TLS + Agent setup guide
└── .env.example
```

---

## Quickstart

### Local Development

```bash
git clone https://github.com/Schereo/deckmaster.git
cd deckmaster
cp .env.example .env

# Install dependencies without downloading headless Chromium
PUPPETEER_SKIP_DOWNLOAD=true npm ci

# Start API server (http://127.0.0.1:3000) and Vite client (http://localhost:5173)
npm run dev:server
npm run dev:client
```

Production build & verification commands:

```bash
npm run typecheck
npm run build
npm test
npm start
```

### Docker (Self-Hosted)

```bash
cp .env.example .env
# Edit .env and set DECKMASTER_ADMIN_PASSWORD, DECKMASTER_API_TOKEN, DECKMASTER_SESSION_SECRET

docker compose up -d --build
curl -fsS http://127.0.0.1:3000/api/health
```

On first start with an empty `./data` directory, DeckMaster automatically seeds default themes and the `welcome` deck from `/app/seed-data`.

For full remote deployment instructions (domain setup, secrets generation, Caddy / Nginx / Traefik TLS configs, backups, and connecting remote AI agents), see **[DEPLOYMENT.md](./DEPLOYMENT.md)**.

---

## Presenter Keyboard Shortcuts & URL Modes

| Key / Query | Action |
| --- | --- |
| `→` / `Space` *(also `PageDown` / `Enter`)* | Next slide |
| `←` *(also `PageUp` / `Backspace`)* | Previous slide |
| `Home` / `End` | Jump to first / last slide |
| `N` | Toggle speaker notes overlay |
| `F` | Toggle fullscreen |
| `G` | Toggle slide grid overview |
| `D` | Open current slide's live demo URL |
| `S` | Open speaker view / notes |
| `E` | Toggle manual browser edit mode *(admin login required)* |
| `C` | Toggle inline review comment pinning *(admin login required)* |
| `?all` | Render all slides stacked vertically in a scrollable document |
| `?print` | Render print layout (1920×1080 `@page`) and open browser Print / Save as PDF |

---

## CLI Reference

Run commands locally during development with `npm run cli -- <command>` (or `deckmaster <command>` after `npm run build && npm link`):

| Command | Description |
| --- | --- |
| `new` | Scaffold a new deck under `DATA_DIR/decks/<slug>` (`--tags work,volt` files it under tags) |
| `list` | List local decks with slide counts and open comment counts |
| `check` | Validate a deck's manifest, slide HTML files, and asset references |
| `import-pptx` | Import slides and assets from an existing `.pptx` deck |
| `import-html` | Convert a standalone HTML presentation into DeckMaster's file-per-slide layout |
| `export-html` | Build a self-contained single-file HTML presentation with embedded assets |
| `comments` | Print open inline review comments as structured Markdown for AI review |
| `push` | Push a local deck sync bundle to `DECKMASTER_REMOTE_URL` using `DECKMASTER_API_TOKEN` |
| `pull` | Pull a remote deck sync bundle (slides, assets, edits, comments) to local `DATA_DIR` |

Example remote sync workflow:

```bash
# Store DECKMASTER_REMOTE_URL and DECKMASTER_API_TOKEN securely in .env (chmod 600)
./scripts/set-api-key.sh

# The CLI auto-loads .env / .env.local from your working directory
npm run cli -- pull my-deck
npm run cli -- comments my-deck
npm run cli -- check my-deck
npm run cli -- push my-deck
```

---

## MCP Server & AI Agent Workflow

DeckMaster serves a **Streamable HTTP MCP server** at `/mcp`, authenticated via `Authorization: Bearer <DECKMASTER_API_TOKEN>`. The REST API and MCP expose the same capabilities (both share `src/server/operations.ts`):

| Capability | REST API | MCP tool |
|---|---|---|
| Themes | `GET /api/themes`, `GET/PUT/DELETE /api/themes/:name` | `list_themes`, `get_theme`, `upsert_theme`, `delete_theme` |
| Import theme from `.pptx` | `POST /api/import/pptx-theme` (multipart `file`, `name`, `label`) | `import_pptx_theme` (base64) |
| Decks | `GET/POST /api/decks`, `GET/PATCH/DELETE /api/decks/:slug`, `POST /api/decks/:slug/duplicate` | `list_decks`, `create_deck`, `get_deck`, `update_deck_meta`, `delete_deck`, `duplicate_deck` |
| Import standalone HTML deck | `POST /api/import/html` (JSON `slug`, `html`) | `import_html_deck` |
| Slides | `POST /api/decks/:slug/slides`, `GET/PUT/DELETE …/slides/:id`, `PUT …/slides/reorder` | `create_slide`, `get_slide`, `upsert_slide`, `delete_slide`, `reorder_slides` |
| Review comments | `GET/POST …/comments` (`?format=markdown`), `PATCH/DELETE …/comments/:id` | `list_comments`, `add_comment`, `update_comment`, `resolve_comment`, `delete_comment` |
| Assets | `GET/POST …/assets`, `DELETE …/assets/:filename`, `GET /decks/:slug/assets/:filename` | `list_assets`, `upload_asset` (base64), `get_asset`, `delete_asset` |
| Generate images (ChatGPT subscription via Codex) | `POST …/assets/generate` (JSON `prompt`, `aspect`, `filename`, `referenceAssets`), `GET /api/image-generation/status` | `generate_image` |
| Improve wording (ChatGPT subscription via Codex) | `POST …/wording` (JSON `slideIds`, `instructions`, `includeNotes`, `apply`), `POST /api/wording` (JSON `text`, `context`), `GET /api/codex/status` | `improve_wording` |
| Validate deck (incl. design lint against generic AI-slide patterns) | `GET …/check` | `check_deck` |
| Export single-file HTML | `GET …/export/html` | `export_html` |
| Sync bundle (backup/copy) | `GET …/sync/bundle`, `POST …/sync/import` | `export_deck_bundle`, `import_deck_bundle` |

PDF and PPTX export render in the browser studio and are not available headlessly.

`generate_image` and `improve_wording` run the bundled Codex CLI under a ChatGPT login on the server (no API key; they count against that account's Codex usage). `generate_image` saves the picture as a deck asset; `improve_wording` rewrites slide copy by DeckMaster's writing rules and applies only proposals that keep the HTML structure. The MCP server tells agents to prefer it for wording. Setup: [DEPLOYMENT.md, step 5d](./DEPLOYMENT.md#5d-image-generation-over-a-chatgpt-subscription-optional).

See **[DEPLOYMENT.md](./DEPLOYMENT.md)** for MCP client configuration and **[skills/deckmaster/SKILL.md](./skills/deckmaster/SKILL.md)** for the agent presentation authoring skill.

---

Decks can carry **tags** such as `Work` or `Volt`. The dashboard shows them as filter chips above the deck list, and `/?tag=Volt` opens the list already filtered. Set them from a deck's menu (Edit tags), when creating a deck, with `PATCH /api/decks/:slug` (`{"tags": [...]}`) or with `update_deck_meta`. Tags are returned to signed-in admins only.

## Security & Visibility Model

- **Slides are sandboxed.** Slide HTML, deck CSS, theme CSS and the brand logo are authored content that invited editors can change. The app renders every slide in an `<iframe sandbox="allow-same-origin">`: nothing in it can run script (no `<script>`, no inline handlers, no `javascript:` links, and none of that in nested frames), and its CSS cannot touch the app's own interface. Links on a slide open in a new tab; video and audio controls work as usual. Third-party embeds that need script inside a slide will not run. Uploaded assets and the HTML export are served with `Content-Security-Policy: sandbox`, so opening one directly never runs code on the app's origin.

- **Deck Visibility**:
  - `public`: Visible in the deck library and accessible to anyone.
  - `unlisted`: Accessible via its unique `shareToken` link without appearing in public listings.
  - `private`: Accessible only to authenticated admins, invited per-deck collaborators, or Bearer API token holders.

---

## Declarative Animations & Live Collaboration

- **Zero-JS Declarative Animation Engine**: Authors and AI agents can add `data-anim` (`fade-up`, `blur-in`, `clip-reveal`, `flip-in`, `pop`, `draw` for SVG paths), `data-stagger`, `data-motion` (`float-slow`, `pulse-glow`, `shimmer`, `flow`), `data-count`, and `data-step` directly in slide HTML. Animations run in the presenter, stacked `?all` preview, Edit Studio (with `▶ Replay`), and standalone HTML exports, while overview cards, `?print`, PDF, PPTX, and `prefers-reduced-motion` render cleanly at rest.
- **Multi-User Collaboration & Bilingual Email Invites**: Invite **Editors** or **Reviewers** per deck via **Share → Invite Collaborators** (or `+ Invite` in Edit Studio) with HTML email previews in **English** or **Deutsch** and a Magic Link fallback (`?invite=<token>`). Edits, pins, and CLI/MCP pushes sync live over Server-Sent Events (SSE), and concurrent slide edits are guarded by `baseRevision` conflict detection (`409 SLIDE_CONFLICT`).
- **Optional Mail Env Vars**: Set `RESEND_API_KEY` (or `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`) plus `MAIL_FROM` and `DECKMASTER_INVITER_NAME` in `.env` / Coolify to deliver invite emails directly.
- **Authentication**:
  - Browser manual editing, deck creation/deletion, visibility updates, and inline comment posting require logging in with `DECKMASTER_ADMIN_PASSWORD` (HMAC-signed HTTP-only cookie using `DECKMASTER_SESSION_SECRET`).
  - Remote automation (`/mcp`, `/api/decks/:slug/sync/*`, CLI `push`/`pull`) authenticates with `DECKMASTER_API_TOKEN`.

---

## License

[MIT](./LICENSE)
