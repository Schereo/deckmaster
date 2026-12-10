<div align="center">

<img src="docs/logo.svg" alt="Decktron" width="96" height="96" />

# Decktron

**HTML decks in disguise.**<br />
AI-first, self-hosted `1920×1080` presentation studio. Draft slides with coding agents over MCP or CLI, pin visual review feedback in the browser, edit live, and transform into HTML, PDF, or PowerPoint — with **zero headless Chromium**.

[![CI](https://github.com/Schereo/decktron/actions/workflows/ci.yml/badge.svg)](https://github.com/Schereo/decktron/actions/workflows/ci.yml)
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
git clone https://github.com/Schereo/decktron.git && cd decktron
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

The easiest way: open a deck, choose **Share › Connect your AI agent**, enter a name for the agent (“Tim’s Claude”) and click **Create token**. You get a token for that agent and the setup for Claude Code, Codex or JSON ready to copy. Each agent gets its own token, shown once and revocable on its own, and appears in the editor under its name and in its own color. The server's API token works too; agents on it name themselves with `?agent=Tim%E2%80%99s%20Claude` on the URL (or an `X-Decktron-Agent` header), otherwise the editor shows the program (Claude Code, Codex) or “AI Agent”. Everyone with the deck open sees live what an agent does.

**People you invite connect their own agent** from the same dialog: they create a personal token there (`dm_agt.…`, shown once). Their agent opens only that deck, with their role (reviewers read and comment, editors also change slides, the deck design and uploads), and shows up as “Anna’s agent”. It stops working when you remove them, the invitation expires, or they create a new token; image generation, wording and anything outside the deck stay with you.

And install the bundled slide-authoring skill ([skills/decktron/SKILL.md](./skills/decktron/SKILL.md)):

```bash
mkdir -p ~/.claude/skills/decktron && cp skills/decktron/SKILL.md ~/.claude/skills/decktron/SKILL.md
```

---

## Docs & Community

- **[Full Reference](./docs/REFERENCE.md)** — MCP tools, REST API, CLI commands, shortcuts, deck layout & tool comparison
- **[Deployment Guide](./DEPLOYMENT.md)** — VPS, Caddy / Nginx / Traefik / Coolify, TLS, backups & optional Codex setup
- **[Contributing](./CONTRIBUTING.md)** · **[Security](./SECURITY.md)** · **[MIT License](./LICENSE)**
