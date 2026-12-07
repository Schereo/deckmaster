<div align="center">

<img src="docs/logo.svg" alt="DeckMaster" width="84" height="84" />

# DeckMaster

**AI-first, self-hosted HTML presentation studio.**<br />
Draft `1920×1080` slides with coding agents over MCP or CLI, pin visual review feedback in the browser, edit live, and export to HTML, PDF, or PowerPoint — with **zero headless Chromium**.

[![CI](https://github.com/Schereo/deckmaster/actions/workflows/ci.yml/badge.svg)](https://github.com/Schereo/deckmaster/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-ee7b4a.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-7dd3fc)](#connect-your-ai-agent)
[![Zero Chromium](https://img.shields.io/badge/Docker-~200%20MB%20%C2%B7%20Zero%20Chromium-2496ED?logo=docker&logoColor=white)](#quickstart)

[Quickstart](#quickstart) · [Agent Setup](#connect-your-ai-agent) · [Full Reference](./docs/REFERENCE.md) · [Deployment](./DEPLOYMENT.md)

<br />

<img src="docs/screenshots/edit-studio.png" alt="DeckMaster Edit Studio" width="100%" />

</div>

---

## How It Works

<div align="center">
  <img src="docs/graphics/workflow.svg" alt="AI to Human DeckMaster workflow" width="100%" />
</div>

## Highlights

<div align="center">
  <img src="docs/graphics/bento.svg" alt="DeckMaster feature highlights" width="100%" />
</div>

## Visual Tour

<div align="center">

| Deck Library & Tag Filters | Live 1920×1080 Presenter |
| :---: | :---: |
| <img src="docs/screenshots/dashboard.png" alt="DeckMaster Deck Library" /> | <img src="docs/screenshots/presenter.png" alt="DeckMaster Live Presenter" /> |

</div>

<div align="center">
  <img src="docs/screenshots/review-comments.png" alt="Visual element-pinned review comments with CSS selector and one-click AI prompt" width="100%" />
  <br />
  <sub><strong>Pin feedback directly on slides (<code>C</code>):</strong> captures exact CSS selector, text snippet &amp; computed styles for your AI agent.</sub>
</div>

---

## Quickstart

**Docker Compose** *(recommended — seeds 3 themes & a welcome deck on first boot)*:

```bash
git clone https://github.com/Schereo/deckmaster.git && cd deckmaster
cp .env.example .env   # set DECKMASTER_ADMIN_PASSWORD, DECKMASTER_API_TOKEN, DECKMASTER_SESSION_SECRET
docker compose up -d --build
```

> Want a pure Node image without the optional Codex CLI binary? Build with `docker build --build-arg ENABLE_CODEX_IMAGE_GEN=false -t deckmaster .`

**Local Development** *(Node.js 22+)*:

```bash
PUPPETEER_SKIP_DOWNLOAD=true npm ci
npm run dev:server   # API on :3000
npm run dev:client   # Vite UI on :5173
```

---

## Connect Your AI Agent

Add DeckMaster's Streamable HTTP MCP server to Claude Code, Codex, or Cursor:

```json
{
  "mcpServers": {
    "deckmaster": {
      "type": "http",
      "url": "https://slides.example.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_DECKMASTER_API_TOKEN" }
    }
  }
}
```

And install the bundled slide-authoring skill ([skills/deckmaster/SKILL.md](./skills/deckmaster/SKILL.md)):

```bash
mkdir -p ~/.claude/skills/deckmaster && cp skills/deckmaster/SKILL.md ~/.claude/skills/deckmaster/SKILL.md
```

---

## Docs & Community

- **[Full Reference](./docs/REFERENCE.md)** — MCP tools, REST API, CLI commands, shortcuts, deck layout & tool comparison
- **[Deployment Guide](./DEPLOYMENT.md)** — VPS, Caddy / Nginx / Traefik / Coolify, TLS, backups & optional Codex setup
- **[Contributing](./CONTRIBUTING.md)** · **[Security](./SECURITY.md)** · **[MIT License](./LICENSE)**
