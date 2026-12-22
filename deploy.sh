#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
branch="$(git rev-parse --abbrev-ref HEAD)"
if [[ "$branch" != "main" ]]; then
  echo "deploy.sh must run on main (on $branch)" >&2
  exit 1
fi
cd worker && npx wrangler deploy
echo "https://mccarrison.me/mastermind/"
