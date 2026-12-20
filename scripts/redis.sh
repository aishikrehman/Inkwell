#!/bin/bash
set -euo pipefail
if [ -z "${WI_REDIS_PASS:-}" ] || [ ${#WI_REDIS_PASS} -lt 24 ]; then echo "WI_REDIS_PASS is not set (24+ characters)" >&2; exit 1; fi
printf 'requirepass %s\n' "$WI_REDIS_PASS" | exec redis-server - --port 6379 --bind 0.0.0.0 --protected-mode no --maxmemory "${WI_REDIS_MAXMEMORY:-200mb}" --maxmemory-policy noeviction --save '' --appendonly no
