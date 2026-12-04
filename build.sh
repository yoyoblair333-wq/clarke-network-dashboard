#!/bin/bash
# Build: bundle the dashboard and the staking page, stamping cache-busting versions into the HTML,
# and wrap the static pages in src/pages/ with the shared header and footer.
set -e
npx esbuild src/app.js --bundle --minify --format=iife --target=es2020 --outfile=docs/app.js
npx esbuild src/widget.js --bundle --minify --format=iife --target=es2020 --outfile=docs/widget.js
npx esbuild src/explorer.js --bundle --minify --format=iife --target=es2020 --outfile=docs/explorer.js
npx esbuild src/stake.js --bundle --minify --format=iife --target=es2020 --outfile=docs/stake.js
npx esbuild src/consensus.js --bundle --minify --format=iife --target=es2020 --outfile=docs/consensus.js
npx esbuild src/contracts.js --bundle --minify --format=iife --target=es2020 --outfile=docs/contracts.js
npx esbuild src/chooser.js --bundle --minify --format=iife --target=es2020 --outfile=docs/chooser.js
npx esbuild src/status.js --bundle --minify --format=iife --target=es2020 --outfile=docs/status.js
npx esbuild src/validator.js --bundle --minify --format=iife --target=es2020 --outfile=docs/validator.js
v=$(sha256sum docs/app.js | cut -c1-10); s=$(sha256sum docs/stake.js | cut -c1-10)
sed "s#src=\"app.js\"#src=\"app.js?v=$v\"#" src/index.html > docs/index.html
sed "s#src=\"stake.js\"#src=\"stake.js?v=$s\"#" src/stake.html > docs/stake.html
w=$(sha256sum docs/widget.js | cut -c1-10); sed "s#src=\"widget.js\"#src=\"widget.js?v=$w\"#" src/widget.html > docs/widget.html
x=$(sha256sum docs/explorer.js | cut -c1-10); sed "s#src=\"explorer.js\"#src=\"explorer.js?v=$x\"#" src/explorer.html > docs/explorer.html
k=$(sha256sum docs/consensus.js | cut -c1-10); sed "s#src=\"consensus.js\"#src=\"consensus.js?v=$k\"#" src/consensus.html > docs/consensus.html
q=$(sha256sum docs/contracts.js | cut -c1-10); sed "s#src=\"contracts.js\"#src=\"contracts.js?v=$q\"#" src/contracts.html > docs/contracts.html
r=$(sha256sum docs/chooser.js | cut -c1-10); sed "s#src=\"chooser.js\"#src=\"chooser.js?v=$r\"#" src/chooser.html > docs/chooser.html
u=$(sha256sum docs/status.js | cut -c1-10); sed "s#src=\"status.js\"#src=\"status.js?v=$u\"#" src/status.html > docs/status.html
vh=$(sha256sum docs/validator.js | cut -c1-10); sed "s#src=\"validator.js\"#src=\"validator.js?v=$vh\"#" src/validator.html > docs/validator.html
cp src/site.css docs/site.css; c=$(sha256sum docs/site.css | cut -c1-10)
for p in src/pages/*.html; do
  n=$(basename "$p")
  t=$(sed -n 's/^<!--TITLE: \(.*\)-->$/\1/p' "$p"); d=$(sed -n 's/^<!--DESC: \(.*\)-->$/\1/p' "$p")
  python3 - "$p" "docs/$n" "$t" "$d" "$c" <<'PY'
import sys,html
src,out,t,d,c=sys.argv[1:]
head=open('src/_head.txt').read().replace('__TITLE__',html.escape(t)).replace('__DESC__',html.escape(d,quote=True)).replace('__CSSV__',c)
body='\n'.join(l for l in open(src).read().splitlines() if not l.startswith('<!--TITLE:') and not l.startswith('<!--DESC:'))
foot='\n<footer>ForeignRiches Capital · GenLayer Clarke testnet validators · open source: <a href="https://github.com/yoyoblair333-wq/clarke-validator-kit">clarke-validator-kit</a> · <a href="https://github.com/yoyoblair333-wq/clarke-network-dashboard">dashboard source</a></footer>\n</div></body></html>\n'
open(out,'w').write(head+body+foot)
PY
done
echo "built app.js?v=$v consensus.js?v=$k contracts.js?v=$q chooser.js?v=$r status.js?v=$u validator.js?v=$vh stake.js?v=$s site.css?v=$c pages: $(ls src/pages | tr '\n' ' ')"
