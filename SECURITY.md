# Security Policy

## Reporting a Vulnerability

Please **do not** report security vulnerabilities through public GitHub issues.

Instead, use **GitHub Private Vulnerability Reporting** on this repository:

1. Open the repository's **Security** tab on GitHub.
2. Click **Advisories** → **Report a vulnerability**.
3. Include a clear description of the issue, reproduction steps (or proof of concept), impact, and any suggested mitigation.

If private vulnerability reporting is unavailable, open a minimal issue asking the maintainer for a private contact channel without disclosing exploit details publicly.

We aim to acknowledge reports within **72 hours** and coordinate a fix before public disclosure.

---

## Supported Versions

Security fixes are provided for the latest commit on the `main` branch and the most recent tagged release.

---

## Security Model & Deployment Hardening

Decktron is designed to be self-hosted behind a TLS-terminating reverse proxy (see [DEPLOYMENT.md](./DEPLOYMENT.md)):

- **Secrets:** Set strong, unique values for `DECKTRON_ADMIN_PASSWORD`, `DECKTRON_API_TOKEN`, and `DECKTRON_SESSION_SECRET` (e.g. `openssl rand -hex 32`), and restrict `.env` permissions (`chmod 600 .env`). Legacy `DECKMASTER_*` names are also accepted as fallbacks.
- **Network Exposure:** Bind Decktron to `127.0.0.1:3000` (or an internal Docker network) and expose it exclusively over HTTPS via Caddy, Nginx, Traefik, or Coolify.
- **Role & Visibility Boundaries:**
  - `public` decks are readable by anyone; `unlisted` decks require their `shareToken`; `private` decks require admin auth, an active collaborator invite grant, or a Bearer API token.
  - Admin-only metadata (such as `tags` and `shareToken`) is stripped from non-admin and collaborator payloads.
  - The admin connects agents with a token per agent (`dm_adm.…`, made in the browser, stored hashed, shown once, revocable one by one, `/mcp` only) instead of the API token, which the browser never shows.
  - Invited people can create a personal MCP token for their own AI agent (`dm_agt.…`, stored hashed, shown once). It works on `/mcp` only, for that one deck and with that person's role: tools beyond the role (theme and deck management, asset deletion, image generation, wording) are not offered, calls for other decks are refused, and the token dies with the invitation. The `DECKTRON_API_TOKEN` stays with the admin.
- **Sandboxed Slide Rendering:** Every slide renders inside an `<iframe sandbox="allow-same-origin">` so authored slide HTML, deck CSS, theme CSS, and brand SVGs cannot run scripts (`<script>`, inline event handlers, `javascript:` links) or affect the outer app UI. Uploaded assets and HTML exports are served with `Content-Security-Policy: sandbox`, and `decktron check` rejects `<script>` tags while isolating SVG IDs per slide.
- **Upload & Archive Limits:** PPTX imports enforce entry count and unpacked byte limits against zip bombs, and login/API payloads enforce strict request body limits.
- **Optional Image Generation:** When enabled, `generate_image` runs the pinned, SHA-256-verified Codex CLI in a read-only sandbox with a throwaway temp `CODEX_HOME` and stripped environment variables (no Decktron secrets). Build with `--build-arg ENABLE_CODEX_IMAGE_GEN=false` if you want the binary omitted completely.
