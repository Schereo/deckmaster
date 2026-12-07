FROM node:22-slim AS builder
WORKDIR /app

ENV PUPPETEER_SKIP_DOWNLOAD=true

COPY package*.json ./
RUN npm ci

COPY tsconfig*.json vite.config.ts index.html ./
COPY src/ ./src/

RUN npm run build


# Codex CLI for image generation over a ChatGPT subscription (src/server/image-gen.ts):
# pinned release, archives checked against SHA-256 digests (github.com/openai/codex/releases/tag/rust-v0.172.0).
# codex-code-mode-host must sit next to codex: Codex starts it for built-in tools, including the image generator.
# On an update, change the version and all four digests and re-check DISABLED_FEATURES in image-gen.ts.
FROM node:22-slim AS codex
# Set `--build-arg ENABLE_CODEX_IMAGE_GEN=false` to build a pure Node image without the Codex binary.
ARG ENABLE_CODEX_IMAGE_GEN=true
ARG CODEX_VERSION=0.172.0
ARG CODEX_SHA_X64=a2342a8f7f68f088be30620ccfe9cb84162c93a6b56177855961cda3ed6be392
ARG CODEX_SHA_ARM64=0b99526c185a4425fe96a2214fb7b6a6a7f7c1471883b7afbebe97e15e83e79e
ARG CODEX_HOST_SHA_X64=20b0a4bcf332415a5997914c943d04af6c3627af0c379fdbf65400550e352bb4
ARG CODEX_HOST_SHA_ARM64=b6637ebaa353ea3a934d40e3751289a9a39ed81cf96fe3fa3afea11e3840dc68

RUN set -eu; \
  mkdir -p /opt/codex; \
  if [ "$ENABLE_CODEX_IMAGE_GEN" != "true" ]; then \
    exit 0; \
  fi; \
  apt-get update \
  && apt-get install -y --no-install-recommends curl ca-certificates \
  && rm -rf /var/lib/apt/lists/*; \
  case "$(uname -m)" in \
    x86_64) triple=x86_64-unknown-linux-musl; sum=$CODEX_SHA_X64; host_sum=$CODEX_HOST_SHA_X64 ;; \
    aarch64) triple=aarch64-unknown-linux-musl; sum=$CODEX_SHA_ARM64; host_sum=$CODEX_HOST_SHA_ARM64 ;; \
    *) echo "Unsupported architecture for Codex: $(uname -m)" >&2; exit 1 ;; \
  esac; \
  mkdir -p /tmp/codex; cd /tmp/codex; \
  for pair in "codex:$sum" "codex-code-mode-host:$host_sum"; do \
    name="${pair%%:*}"; digest="${pair#*:}"; \
    curl -fsSL "https://github.com/openai/codex/releases/download/rust-v${CODEX_VERSION}/${name}-${triple}.tar.gz" -o "$name.tar.gz"; \
    echo "$digest  $name.tar.gz" | sha256sum -c -; \
    tar -xzf "$name.tar.gz" "${name}-${triple}"; \
    install -m 0755 "${name}-${triple}" "/opt/codex/$name"; \
  done; \
  rm -rf /tmp/codex


FROM node:22-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data \
    SEED_DIR=/app/seed-data \
    CLIENT_DIR=/app/dist/client \
    PUPPETEER_SKIP_DOWNLOAD=true \
    DECKMASTER_CODEX_BIN=/opt/codex/codex \
    DECKMASTER_CODEX_HOME=/app/codex

COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=codex /opt/codex /opt/codex
COPY data/ /app/seed-data/

# /app/codex holds the Codex login (auth.json); mount a volume there so it survives redeploys.
RUN if [ -x /opt/codex/codex ]; then ln -s /opt/codex/codex /usr/local/bin/codex; fi \
  && mkdir -p /app/data /app/codex \
  && chown -R node:node /app/data /app/seed-data /app/codex \
  && chmod 0700 /app/codex

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/server/index.js"]
