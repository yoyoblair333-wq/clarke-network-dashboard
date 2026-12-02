#!/bin/bash
# Build: bundle app.js and stamp a cache-busting version into index.html
set -e
npx esbuild src/app.js --bundle --minify --format=iife --target=es2020 --outfile=docs/app.js
v=$(sha256sum docs/app.js | cut -c1-10)
sed "s#src=\"app.js\"#src=\"app.js?v=$v\"#" src/index.html > docs/index.html
echo "built app.js?v=$v"
