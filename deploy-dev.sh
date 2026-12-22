#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
branch="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$branch" == "main" ]]; then
  echo "deploy-dev.sh must not run on main" >&2
  exit 1
fi
cd worker && npx wrangler deploy --config wrangler.dev.toml
echo "https://mccarrison.me/masterminddev/"
