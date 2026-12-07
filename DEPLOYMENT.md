# Remote Server Deployment Guide

This guide walks through deploying **DeckMaster** on a remote Linux server behind a TLS reverse proxy using **`slides.example.com`** as a concrete example. Replace `slides.example.com` with your own domain wherever it appears.

DeckMaster runs as a lightweight Node.js 22 container (~150–250 MB image, zero headless Chromium) and stores all decks, slides, assets, themes, and inline review comments as plain files in `./data`.

---

## Prerequisites

- **Server**: Any Linux VPS/VM with **>= 512 MB RAM** (1 GB+ comfortable) and >= 1 GB free disk space.
- **Software**:
  - Docker Engine + Docker Compose v2 (`docker compose version`)
  - `git` and `openssl`
  - One TLS reverse proxy on the host or Docker network: **Caddy** (recommended), **Nginx + Certbot**, or **Traefik**.
- **DNS & Firewall**:
  - DNS `A` (and optionally `AAAA`) record for `slides.example.com` pointing to your server's public IP.
  - Inbound ports `80` and `443` open in your firewall; keep port `3000` private (DeckMaster binds to `127.0.0.1:3000` by default).

---

## Step 1: Clone the Repository

SSH into your server and clone DeckMaster into your preferred directory (for example `/opt/deckmaster` or `~/deckmaster`):

```bash
git clone https://github.com/Schereo/deckmaster.git
cd deckmaster
```

---

## Step 2: Generate Secrets & Create `.env`

Copy the environment template and generate cryptographically random secrets:

```bash
cp .env.example .env
openssl rand -hex 32   # copy output -> DECKMASTER_API_TOKEN
openssl rand -hex 32   # copy output -> DECKMASTER_SESSION_SECRET
```

Edit `.env` (for example with `nano .env`) and fill in your production values:

```dotenv
DECKMASTER_ADMIN_PASSWORD=choose-a-strong-admin-password
DECKMASTER_API_TOKEN=<first-64-char-hex-from-openssl>
DECKMASTER_SESSION_SECRET=<second-64-char-hex-from-openssl>
DECKMASTER_PUBLIC_URL=https://slides.example.com

PORT=3000
HOST=0.0.0.0

GIT_AUTOCOMMIT=false
GIT_AUTOPUSH=false
```

Lock down `.env` file permissions and prepare the persistent `./data` directory so the container's unprivileged `node` user (UID/GID `1000`) can write to it:

```bash
chmod 600 .env
mkdir -p data
sudo chown -R 1000:1000 data
```

> **First-boot auto-seeding:** The Docker image bundles default themes and a `welcome` deck in `/app/seed-data`. When `./data` is empty on first startup, DeckMaster automatically copies them into `/app/data` (`./data` on the host).

---

## Step 3: Build, Start & Verify Health

Build and start the container in the background:

```bash
docker compose up -d --build
```

Check container status and verify the local health endpoint:

```bash
docker compose ps
curl -fsS http://127.0.0.1:3000/api/health
```

If you need to inspect startup logs:

```bash
docker compose logs -f deckmaster
```

---

## Step 4: Configure a Reverse Proxy with TLS

DeckMaster listens only on `127.0.0.1:3000`. Put a TLS-terminating reverse proxy in front of it. Choose **one** of the options below.

### Option A: Caddy (Recommended — Automatic HTTPS)

Install Caddy, then edit `/etc/caddy/Caddyfile`:

```caddyfile
slides.example.com {
    encode zstd gzip

    reverse_proxy 127.0.0.1:3000 {
        # Ensure Streamable HTTP / MCP responses flush immediately without buffering
        flush_interval -1
    }
}
```

Validate and reload Caddy:

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

---

### Option B: Nginx + Certbot

Create `/etc/nginx/sites-available/slides.example.com`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name slides.example.com;

    # Allow larger deck sync bundles, PPTX/HTML imports, and media assets
    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;

        # Required for clean Streamable HTTP / MCP streaming
        proxy_buffering off;
        proxy_read_timeout 300s;
    }
}
```

Enable the site, verify syntax, reload Nginx, and obtain a Let's Encrypt certificate with Certbot:

```bash
sudo ln -s /etc/nginx/sites-available/slides.example.com /etc/nginx/sites-enabled/
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d slides.example.com
```

*(Ensure `client_max_body_size 30m;` remains inside the SSL `server { ... }` block Certbot generates, or place it in the `http { ... }` block of `/etc/nginx/nginx.conf`.)*

---

### Option C: Traefik (Docker Labels)

If Traefik is already running in Docker on an external network (e.g., `proxy`), create a `docker-compose.override.yml` alongside `docker-compose.yml` (keep `docker-compose.override.yml` untracked or local to the server):

```yaml
services:
  deckmaster:
    networks:
      - proxy
    labels:
      - "traefik.enable=true"
      - "traefik.docker.network=proxy"
      - "traefik.http.routers.deckmaster.rule=Host(`slides.example.com`)"
      - "traefik.http.routers.deckmaster.entrypoints=websecure"
      - "traefik.http.routers.deckmaster.tls.certresolver=letsencrypt"
      - "traefik.http.services.deckmaster.loadbalancer.server.port=3000"

networks:
  proxy:
    external: true
```

Apply the override:

```bash
docker compose up -d
```

### Tell DeckMaster About the Proxy (Recommended)

Failed admin sign-ins are throttled per client: after 10 failures within 15 minutes a client has to wait 1 s, then 2 s, 4 s …, never longer than 60 s, and a successful sign-in clears the count. A browser that has signed in successfully before is counted on its own, so someone guessing passwords cannot lock you out of your usual browser. The CLI and MCP clients use the API token and are never throttled.

Behind a reverse proxy every request arrives from the proxy's address, so by default all visitors share one counter. To count each visitor separately, set how many proxies in front of DeckMaster append the client address to `X-Forwarded-For`:

```dotenv
DECKMASTER_TRUST_PROXY=1   # Caddy, Nginx, Traefik or Coolify; 2 with a CDN in front of them
```

Only set this when DeckMaster's port is reachable **solely through the proxy** (the setups above bind it to `127.0.0.1` or keep it behind the firewall). If clients can reach the port directly, they can send their own `X-Forwarded-For` header. `docker-compose.coolify.yml` sets it to `1` by default, because that setup keeps the port behind ufw; set it to `0` there if your port is reachable without Traefik.

Invite links are not affected by any of this: a valid invite link always works, and only failed invite attempts are slowed down.

### Limits Built Into DeckMaster

The server enforces its own limits, independent of the proxy: request bodies per route (16 KB for sign-in, invites and presence, 256 KB for comments, 1 MB for other JSON, 26 MB for uploads and PPTX imports, 48 MB for slide and deck edits, 64 MB for HTML imports, 600 MB for sync bundles and `/mcp`), 32 MB per slide, 2 MB per deck stylesheet edit, 2,000 assets or 1 GB of assets per deck, and 5,000 comments or 16 MB of comment text per deck. Uploads and other growing writes are refused while less than 256 MB of disk would stay free (`DECKMASTER_MIN_FREE_DISK_MB`). The Nginx example's `client_max_body_size 30m` is lower than the sync bundle limit; raise it if you push decks with more than ~20 MB of assets.

### Verify External HTTPS Access

From your workstation (or the server):

```bash
curl -fsS https://slides.example.com/api/health
```

Open `https://slides.example.com` in a browser and test logging in with `DECKMASTER_ADMIN_PASSWORD`.

---

## Step 5: Connect Local AI Agents & CLI from Your Workstation

### 5a. Install the DeckMaster Agent Skill

Install `skills/deckmaster/SKILL.md` into your coding agent's skill directory so your agent understands DeckMaster's HTML slide layout conventions, design tokens, and review-comment workflow. For example, with Claude Code or Codex:

```bash
# User-global skill install example (from a local clone of deckmaster):
mkdir -p ~/.claude/skills/deckmaster
cp skills/deckmaster/SKILL.md ~/.claude/skills/deckmaster/SKILL.md
```

### 5b. Sync Decks with the Local CLI (`push` / `pull`)

On your local workstation (in a local clone with dependencies installed via `PUPPETEER_SKIP_DOWNLOAD=true npm ci`), export your remote server URL and API token:

```bash
export DECKMASTER_REMOTE_URL="https://slides.example.com"
export DECKMASTER_API_TOKEN="<your-DECKMASTER_API_TOKEN>"
```

Workflow examples:

```bash
# Pull an existing deck (including browser edits & review comments) to ./data/decks/<slug>
npm run cli -- pull <slug>

# Print open inline review comments from the browser as Markdown
npm run cli -- comments <slug>

# Validate local manifest, slide HTML files, and asset references
npm run cli -- check <slug>

# Push local changes back to the remote DeckMaster server
npm run cli -- push <slug>
```

*(If you run `npm run build && npm link`, you can invoke `deckmaster` directly instead of `npm run cli --`.)*

### 5c. Connect via Streamable HTTP MCP (`/mcp`)

DeckMaster exposes a Streamable HTTP Model Context Protocol server at:

```text
https://slides.example.com/mcp
```

Authenticate requests with `Authorization: Bearer <DECKMASTER_API_TOKEN>`. Example MCP client configuration (`.mcp.json` / Claude Code / compatible HTTP MCP clients):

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

You can verify that `/mcp` rejects unauthenticated requests cleanly:

```bash
curl -i https://slides.example.com/mcp
```

### 5d. Image Generation and Wording over a ChatGPT Subscription (Optional)

The MCP tool `generate_image` (REST: `POST /api/decks/:slug/assets/generate`) lets agents create images and saves them straight into the deck's `assets/`. `improve_wording` (REST: `POST /api/decks/:slug/wording`, `POST /api/wording`) lets Codex rewrite slide copy. Both share one queue and one login. The Docker image ships the **Codex CLI** (pinned version, release checksums verified at build time); Codex draws with OpenAI's image model under a ChatGPT login, so images count against that account's Codex usage instead of an API key.

Codex runs locked down for every request: no shell, browser, apps or plugins, read-only sandbox, a minimal environment without DeckMaster's secrets, and a throwaway `CODEX_HOME` in a temp directory that is deleted after the run. Only the prompt, any reference images and, for wording, the selected slides' text and HTML leave the server. Set `DECKMASTER_CODEX_TEXT_MODEL` to pick a different model for wording (default: Codex's default model). Requests run one at a time, about 30–90 seconds each.

The login lives in `/app/codex` (`DECKMASTER_CODEX_HOME`), a separate volume outside `./data`, so git sync never sees it. Log in once per server with a device code:

1. In ChatGPT → Settings → Security, allow device code login for Codex.
2. Run the login inside the container and open the printed link:

   ```bash
   docker compose exec -e CODEX_HOME=/app/codex -e HOME=/app/codex deckmaster codex login --device-auth
   # Coolify (container name changes per deploy):
   docker exec -it -e CODEX_HOME=/app/codex -e HOME=/app/codex "$(docker ps -qf name=deckmaster | head -1)" codex login --device-auth
   ```

3. Check the status with `curl -H "Authorization: Bearer $DECKMASTER_API_TOKEN" https://slides.example.com/api/image-generation/status` → `{"installed":true,"loggedIn":true}`.

Use a separate login for the server rather than copying `auth.json` from a workstation: Codex rotates refresh tokens, and two copies of one login invalidate each other. Without a login, `generate_image` answers with a clear error and everything else keeps working. If you do not need server-side image generation and want an even leaner pure-Node image, build with `--build-arg ENABLE_CODEX_IMAGE_GEN=false`. Outside Docker, set `DECKMASTER_CODEX_BIN` and `DECKMASTER_CODEX_HOME` yourself.

---

## Step 6: Updating, Backups & Optional Git-Sync

### Updating to a New Release

```bash
cd /path/to/deckmaster
git pull
docker compose up -d --build
```

Your `./data` directory is bind-mounted at `/app/data`, so decks, themes, and comments persist across rebuilds. The Codex login for image generation lives in its own named volume (`/app/codex`) and survives rebuilds too.

### Backups

All mutable application state lives inside `./data` (plus your secrets in `.env`):

```bash
tar -czf "deckmaster-data-$(date +%F).tar.gz" data/
```

Store backups of `data/` and `.env` off-host (do **not** commit `.env` to Git).

### Optional Git-Sync Inside `./data`

The runtime container includes `git` and `ca-certificates`. If you want every browser edit, slide update, and review comment automatically committed to version control inside `./data`:

1. Initialize a Git repository inside `./data` and configure a local commit identity (so commits work inside the container as UID `1000`):

   ```bash
   git init data
   git -C data config user.name "DeckMaster"
   git -C data config user.email "deckmaster@slides.example.com"
   git -C data add -A
   git -C data commit -m "Initial deck data"
   sudo chown -R 1000:1000 data
   ```

2. Optionally add a remote (for `GIT_AUTOPUSH=true`):

   ```bash
   git -C data remote add origin https://<token>@github.com/<you>/<your-decks-repo>.git
   git -C data branch -M main
   git -C data push -u origin main
   sudo chown -R 1000:1000 data
   ```

3. Enable auto-commit (and optionally auto-push) in `.env`:

   ```dotenv
   GIT_AUTOCOMMIT=true
   GIT_AUTOPUSH=false
   ```

4. Recreate the container to apply the updated `.env`:

   ```bash
   docker compose up -d
   ```
