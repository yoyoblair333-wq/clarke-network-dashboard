#!/bin/bash
# Build: bundle the dashboard and the staking page, stamping cache-busting versions into the HTML
set -e
npx esbuild src/app.js --bundle --minify --format=iife --target=es2020 --outfile=docs/app.js
npx esbuild src/stake.js --bundle --minify --format=iife --target=es2020 --outfile=docs/stake.js
v=$(sha256sum docs/app.js | cut -c1-10); s=$(sha256sum docs/stake.js | cut -c1-10)
sed "s#src=\"app.js\"#src=\"app.js?v=$v\"#" src/index.html > docs/index.html
sed "s#src=\"stake.js\"#src=\"stake.js?v=$s\"#" src/stake.html > docs/stake.html
echo "built app.js?v=$v stake.js?v=$s"
