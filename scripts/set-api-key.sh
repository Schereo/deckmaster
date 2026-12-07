#!/usr/bin/env bash
set -euo pipefail

# Decktron remote API token setup script.
# Stores DECKTRON_REMOTE_URL / DECKTRON_API_TOKEN safely in .env (chmod 600)
# and verifies authentication against /api/auth/status.

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${DECKTRON_ENV_FILE:-${DECKMASTER_ENV_FILE:-$REPO_DIR/.env}}"
REMOTE_URL=""
VERIFY=true

usage() {
  cat <<EOF
Usage: $(basename "$0") [options]

Speichert Remote-URL und API-Token sicher in .env (chmod 600) und prüft die
Authentifizierung gegen /api/auth/status.

Options:
  --url <url>        Remote-Server-URL vorgeben (Default: https://slides.example.com)
  --env-file <path>  Ziel-Datei statt $REPO_DIR/.env
  --no-verify        Keine Online-Verifikation über curl durchführen
  -h, --help         Hilfe anzeigen
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --url)
      if [[ $# -lt 2 ]]; then
        echo "Fehler: --url benötigt ein Argument." >&2
        exit 1
      fi
      REMOTE_URL="$2"
      shift 2
      ;;
    --env-file)
      if [[ $# -lt 2 ]]; then
        echo "Fehler: --env-file benötigt einen Pfad." >&2
        exit 1
      fi
      ENV_FILE="$2"
      shift 2
      ;;
    --no-verify)
      VERIFY=false
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unbekannte Option: $1" >&2
      usage >&2
      exit 1
      ;;
  esac
done

trim_ws() {
  local s="$1"
  s="${s//$'\r'/}"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

unquote_env() {
  local v="$1"
  if [[ ${#v} -ge 2 ]]; then
    if [[ "$v" == \"*\" ]]; then
      v="${v:1:${#v}-2}"
    elif [[ "$v" == \'*\' ]]; then
      local sq="'"
      local esc="'\\''"
      v="${v:1:${#v}-2}"
      v="${v//$esc/$sq}"
    fi
  fi
  printf '%s' "$v"
}

read_existing_env_var() {
  local file="$1"
  local key="$2"
  [[ -f "$file" ]] || return 1
  local line
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${key}=" "$file" | tail -n 1 || true)"
  [[ -n "$line" ]] || return 1
  local raw="${line#*=}"
  raw="$(trim_ws "$raw")"
  unquote_env "$raw"
}

DEFAULT_URL="https://slides.example.com"
if [[ -f "$ENV_FILE" ]]; then
  EXISTING_URL="$(read_existing_env_var "$ENV_FILE" "DECKTRON_REMOTE_URL" || read_existing_env_var "$ENV_FILE" "DECKTRON_REMOTE" || read_existing_env_var "$ENV_FILE" "DECKMASTER_REMOTE_URL" || read_existing_env_var "$ENV_FILE" "DECKMASTER_REMOTE" || true)"
  if [[ -n "${EXISTING_URL:-}" ]]; then
    DEFAULT_URL="$EXISTING_URL"
  fi
fi
DEFAULT_URL="${DEFAULT_URL%/}"

if [[ -z "$REMOTE_URL" ]]; then
  if [[ -t 0 ]]; then
    read -r -p "Remote-URL [$DEFAULT_URL]: " INPUT_URL
  else
    IFS= read -r INPUT_URL || INPUT_URL=""
  fi
  INPUT_URL="$(trim_ws "${INPUT_URL:-}")"
  REMOTE_URL="${INPUT_URL:-$DEFAULT_URL}"
fi
REMOTE_URL="$(trim_ws "$REMOTE_URL")"
REMOTE_URL="${REMOTE_URL%/}"

if [[ -z "$REMOTE_URL" ]]; then
  echo "Fehler: Remote-URL darf nicht leer sein." >&2
  exit 1
fi

TOKEN=""
if [[ -t 0 ]]; then
  read -r -s -p "DECKTRON_API_TOKEN (Eingabe unsichtbar): " TOKEN
  printf '\n'
else
  IFS= read -r TOKEN || TOKEN=""
fi
TOKEN="$(trim_ws "$TOKEN")"

if [[ -z "$TOKEN" ]]; then
  echo "Fehler: Kein API-Token eingegeben. Abbruch." >&2
  exit 1
fi

sq_escape() {
  local v="$1"
  local sq="'"
  local esc="'\\''"
  printf '%s' "${v//$sq/$esc}"
}

mkdir -p "$(dirname "$ENV_FILE")"
OLD_UMASK="$(umask)"
umask 077
TMP_FILE="$(mktemp "$(dirname "$ENV_FILE")/.env.tmp.XXXXXX")"
trap 'rm -f "$TMP_FILE"' EXIT

if [[ -f "$ENV_FILE" ]]; then
  grep -Ev '^[[:space:]]*(export[[:space:]]+)?(DECKTRON_REMOTE_URL|DECKTRON_REMOTE|DECKTRON_API_TOKEN|DECKTRON_TOKEN|DECKMASTER_REMOTE_URL|DECKMASTER_REMOTE|DECKMASTER_API_TOKEN|DECKMASTER_TOKEN)=' "$ENV_FILE" > "$TMP_FILE" || true
  if [[ -s "$TMP_FILE" ]]; then
    # Ensure trailing newline before appending managed entries
    [[ "$(tail -c 1 "$TMP_FILE" | wc -l)" -eq 0 ]] && printf '\n' >> "$TMP_FILE"
  fi
fi

{
  printf "DECKTRON_REMOTE_URL='%s'\n" "$(sq_escape "$REMOTE_URL")"
  printf "DECKTRON_REMOTE='%s'\n" "$(sq_escape "$REMOTE_URL")"
  printf "DECKTRON_API_TOKEN='%s'\n" "$(sq_escape "$TOKEN")"
  printf "DECKTRON_TOKEN='%s'\n" "$(sq_escape "$TOKEN")"
} >> "$TMP_FILE"

chmod 600 "$TMP_FILE"
mv -f "$TMP_FILE" "$ENV_FILE"
chmod 600 "$ENV_FILE"
umask "$OLD_UMASK"

echo "Gespeichert in $ENV_FILE (Rechte: 600) für $REMOTE_URL."

if [[ "$VERIFY" == "true" ]]; then
  if ! command -v curl >/dev/null 2>&1; then
    echo "Hinweis: 'curl' nicht gefunden — Online-Verifikation übersprungen." >&2
    exit 0
  fi

  if ! HEALTH_RESP="$(curl -fsS --max-time 10 "$REMOTE_URL/api/health" 2>&1)"; then
    echo "Warnung: Token gespeichert, aber $REMOTE_URL/api/health war nicht erreichbar: $HEALTH_RESP" >&2
    exit 1
  fi

  ESCAPED_FOR_CURL="${TOKEN//\\/\\\\}"
  ESCAPED_FOR_CURL="${ESCAPED_FOR_CURL//\"/\\\"}"

  AUTH_RESP="$(
    printf 'header = "Authorization: Bearer %s"\n' "$ESCAPED_FOR_CURL" |
      curl -fsS --max-time 10 -K - "$REMOTE_URL/api/auth/status" 2>&1 || true
  )"

  if printf '%s' "$AUTH_RESP" | grep -Eq '"authenticated"[[:space:]]*:[[:space:]]*true'; then
    echo "Authentifizierung erfolgreich bestätigt ($REMOTE_URL/api/auth/status -> authenticated: true)."
  else
    echo "Warnung: Token wurde lokal in $ENV_FILE gespeichert, aber vom Server abgewiesen." >&2
    echo "Antwort von $REMOTE_URL/api/auth/status: $AUTH_RESP" >&2
    echo "Bitte prüfe, ob DECKTRON_API_TOKEN (oder DECKMASTER_API_TOKEN) in der Server-.env / Docker-Compose-Konfiguration übereinstimmt." >&2
    exit 1
  fi
fi
