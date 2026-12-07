# Contributing to DeckMaster

Thanks for your interest in contributing to **DeckMaster**! Whether you are fixing a bug, improving the editor or MCP server, adding a curated theme, or refining documentation, your help is welcome.

---

## Development Setup

### Prerequisites

- **Node.js 22+** and `npm`
- **Git**
- *(Optional)* Docker Engine + Docker Compose v2 for container builds

### Run Locally

```bash
git clone https://github.com/<your-username>/deckmaster.git
cd deckmaster
cp .env.example .env

# Install dependencies without downloading headless Chromium
PUPPETEER_SKIP_DOWNLOAD=true npm ci

# Start the Hono API server (http://127.0.0.1:3000) and Vite client (http://localhost:5173)
npm run dev:server
npm run dev:client
```

### Verification Commands

Before opening a pull request, make sure all checks pass cleanly:

```bash
npm run typecheck
npm run build
npm test
```

If you changed Docker files, also verify both image variants build cleanly:

```bash
docker build -t deckmaster:local .
docker build --build-arg ENABLE_CODEX_IMAGE_GEN=false -t deckmaster:pure-node .
```

---

## Architecture Principles

When adding features or fixing bugs, please keep DeckMaster's core design goals in mind:

1. **Zero Server-Side Chromium:** Keep PDF (`?print`) and PPTX (`dom-to-pptx`) rendering client-side so the server image stays fast and lightweight (~200 MB).
2. **Minimal Dependencies:** DeckMaster intentionally uses vanilla TypeScript + CSS on the client and a tiny runtime dependency footprint on the server. Avoid adding heavy frameworks or unnecessary packages.
3. **REST API & MCP Parity:** Any deck, slide, theme, asset, or comment capability should live in `src/server/operations.ts` (or `src/server/store.ts`) and be exposed consistently across REST (`src/server/app.ts`) and MCP (`src/server/mcp.ts`).
4. **Git-Friendly Data Format:** Decks remain human-readable files under `data/decks/<slug>/` (`deck.json`, `theme.css`, `slides/*.html`, `comments.json`, `assets/`). Never introduce binary-only state.
5. **Security & Isolation:** Respect role boundaries (`admin`, `editor`, `reviewer`, `public`/`unlisted`), keep path resolution confined to `DATA_DIR`, and preserve upload/unpack limits.

---

## Contributing Built-In Themes

Curated themes live under `data/themes/<theme-name>/` with:

- `theme.json` — matches `ThemeManifestSchema` (`name`, `label`, `description`, `colorScheme`, `tokens`, `fonts`)
- `theme.css` — defines `--dm-*` custom properties and layout styling without breaking the `1920×1080` safe zone (`1680×780` `.content` box)

Test new themes in both the live presenter, Edit Studio, `?all`, `?print` PDF, and browser `.pptx` export.

---

## Pull Request Process

1. Fork the repository and create a focused branch from `main`.
2. Keep changes scoped and include tests under `tests/` for new behavior or bug fixes.
3. Update documentation (`README.md`, `DEPLOYMENT.md`, or `skills/deckmaster/SKILL.md`) when adding user-facing features, endpoints, CLI commands, or MCP tools.
4. Open a pull request describing *what* changed, *why*, and how you verified it (include screenshots or short clips for UI changes).
