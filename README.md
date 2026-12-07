<div align="center">

<img src="docs/logo.svg" alt="Decktron" width="96" height="96" />

# Decktron

**HTML decks in disguise.**<br />
AI-first, self-hosted `1920×1080` presentation studio. Draft slides with coding agents over MCP or CLI, pin visual review feedback in the browser, edit live, and transform into HTML, PDF, or PowerPoint — with **zero headless Chromium**.

[![CI](https://github.com/Schereo/deckmaster/actions/workflows/ci.yml/badge.svg)](https://github.com/Schereo/deckmaster/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-818cf8.svg)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?logo=nodedotjs&logoColor=white)](./package.json)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP-38bdf8)](#connect-your-ai-agent)
[![Zero Chromium](https://img.shields.io/badge/Docker-~200%20MB%20%C2%B7%20Zero%20Chromium-ee7b4a?logo=docker&logoColor=white)](#quickstart)

[Quickstart](#quickstart) · [Agent Setup](#connect-your-ai-agent) · [Full Reference](./docs/REFERENCE.md) · [Deployment](./DEPLOYMENT.md)

<br />

<img src="docs/screenshots/edit-studio.png" alt="Decktron Edit Studio" width="100%" />

</div>

---

## How It Works

<div align="center">
  <img src="docs/graphics/workflow.svg" alt="AI to Human Decktron workflow" width="100%" />
</div>

## Highlights

<div align="center">
  <img src="docs/graphics/bento.svg" alt="Decktron feature highlights" width="100%" />
</div>

---

## Quickstart

**Docker Compose** *(recommended — seeds 3 themes & a welcome deck on first boot)*:

```bash
git clone https://github.com/Schereo/deckmaster.git decktron && cd decktron
cp .env.example .env   # set DECKTRON_ADMIN_PASSWORD, DECKTRON_API_TOKEN, DECKTRON_SESSION_SECRET
docker compose up -d --build
```

> Want a pure Node image without the optional Codex CLI binary? Build with `docker build --build-arg ENABLE_CODEX_IMAGE_GEN=false -t decktron .`

**Local Development** *(Node.js 22+)*:

```bash
PUPPETEER_SKIP_DOWNLOAD=true npm ci
npm run dev:server   # API on :3000
npm run dev:client   # Vite UI on :5173
```

---

## Connect Your AI Agent

Add Decktron's Streamable HTTP MCP server to Claude Code, Codex, or Cursor:

```json
{
  "mcpServers": {
    "decktron": {
      "type": "http",
      "url": "https://slides.example.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_DECKTRON_API_TOKEN" }
    }
  }
}
```

And install the bundled slide-authoring skill ([skills/decktron/SKILL.md](./skills/decktron/SKILL.md)):

```bash
mkdir -p ~/.claude/skills/decktron && cp skills/decktron/SKILL.md ~/.claude/skills/decktron/SKILL.md
```

---

## Docs & Community

- **[Full Reference](./docs/REFERENCE.md)** — MCP tools, REST API, CLI commands, shortcuts, deck layout & tool comparison
- **[Deployment Guide](./DEPLOYMENT.md)** — VPS, Caddy / Nginx / Traefik / Coolify, TLS, backups & optional Codex setup
- **[Contributing](./CONTRIBUTING.md)** · **[Security](./SECURITY.md)** · **[MIT License](./LICENSE)**
