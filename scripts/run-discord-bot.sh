#!/usr/bin/env bash
set -euo pipefail

# Put DISCORD_BOT_TOKEN (and optionally SIMC_BIN) in .env.discord, which git ignores.
PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SECRET_FILE="${SECRET_FILE:-$PROJECT_DIR/.env.discord}"

if [[ ! -f "$SECRET_FILE" ]]; then
  echo "Missing env file: $SECRET_FILE" >&2
  exit 1
fi

cd "$PROJECT_DIR"
set -a
source "$SECRET_FILE"
set +a

exec npm run discord-bot
