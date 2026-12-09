#!/usr/bin/env bash
cd "$(dirname "$0")" && DEMO_DATA=${DEMO_DATA:-$HOME/.lore-demo/data} DEMO_LORE_URL=x DEMO_SIGNIN_METHODS=x docker compose -f docker-compose.demo.yml down "$@"
