#!/bin/sh
set -e
cd "$(dirname "$0")/.."
id=$1; page=$2; title=$3; flag=$4
node scripts/integrate-tool.cjs "$id" "$page" "$title" $flag
node -e "const a=require('./scripts/pending-tools.json').filter(x=>x.id==='$id');require('fs').writeFileSync('scripts/.one.json',JSON.stringify(a))"
node scripts/add-registry.cjs scripts/.one.json >/dev/null
rm -f scripts/.one.json
node scripts/merge-bn.cjs
