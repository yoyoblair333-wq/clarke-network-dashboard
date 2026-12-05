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
npx esbuild src/appeals.js --bundle --minify --format=iife --target=es2020 --outfile=docs/appeals.js
npx esbuild src/weather.js --bundle --minify --format=iife --target=es2020 --outfile=docs/weather.js
npx esbuild src/readiness.js --bundle --minify --format=iife --target=es2020 --outfile=docs/readiness.js
npx esbuild src/autopsy.js --bundle --minify --format=iife --target=es2020 --outfile=docs/autopsy.js
npx esbuild src/dissent.js --bundle --minify --format=iife --target=es2020 --outfile=docs/dissent.js
npx esbuild src/diversity.js --bundle --minify --format=iife --target=es2020 --outfile=docs/diversity.js
npx esbuild src/messages.js --bundle --minify --format=iife --target=es2020 --outfile=docs/messages.js
npx esbuild src/penalties.js --bundle --minify --format=iife --target=es2020 --outfile=docs/penalties.js
npx esbuild src/protocol-changes.js --bundle --minify --format=iife --target=es2020 --outfile=docs/protocol-changes.js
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
ap=$(sha256sum docs/appeals.js | cut -c1-10); sed "s#src=\"appeals.js\"#src=\"appeals.js?v=$ap\"#" src/appeals.html > docs/appeals.html
wx=$(sha256sum docs/weather.js | cut -c1-10); sed "s#src=\"weather.js\"#src=\"weather.js?v=$wx\"#" src/weather.html > docs/weather.html
rd=$(sha256sum docs/readiness.js | cut -c1-10); sed "s#src=\"readiness.js\"#src=\"readiness.js?v=$rd\"#" src/readiness.html > docs/readiness.html
au=$(sha256sum docs/autopsy.js | cut -c1-10); sed "s#src=\"autopsy.js\"#src=\"autopsy.js?v=$au\"#" src/autopsy.html > docs/autopsy.html
ds=$(sha256sum docs/dissent.js | cut -c1-10); sed "s#src=\"dissent.js\"#src=\"dissent.js?v=$ds\"#" src/dissent.html > docs/dissent.html
dv=$(sha256sum docs/diversity.js | cut -c1-10); sed "s#src=\"diversity.js\"#src=\"diversity.js?v=$dv\"#" src/diversity.html > docs/diversity.html
ms=$(sha256sum docs/messages.js | cut -c1-10); sed "s#src=\"messages.js\"#src=\"messages.js?v=$ms\"#" src/messages.html > docs/messages.html
pe=$(sha256sum docs/penalties.js | cut -c1-10); sed "s#src=\"penalties.js\"#src=\"penalties.js?v=$pe\"#" src/penalties.html > docs/penalties.html
pc=$(sha256sum docs/protocol-changes.js | cut -c1-10); sed "s#src=\"protocol-changes.js\"#src=\"protocol-changes.js?v=$pc\"#" src/protocol-changes.html > docs/protocol-changes.html
cp src/site.css docs/site.css; c=$(sha256sum docs/site.css | cut -c1-10)
for p in src/pages/*.html; do
  n=$(basename "$p")
  t=$(sed -n 's/^<!--TITLE: \(.*\)-->$/\1/p' "$p"); d=$(sed -n 's/^<!--DESC: \(.*\)-->$/\1/p' "$p")
  python3 - "$p" "docs/$n" "$t" "$d" "$c" <<'PY'
import sys,html,json,re
src,out,t,d,c=sys.argv[1:]
raw=open(src).read()
head=open('src/_head.txt').read().replace('__TITLE__',html.escape(t)).replace('__DESC__',html.escape(d,quote=True)).replace('__CSSV__',c)
# <!--LANG: xx--> sets <html lang>; <!--LANGSWITCH--> adds hreflang links and the language switcher (src/i18n/guide-languages.json)
m=re.search(r'^<!--LANG: (.*)-->$',raw,re.M); lang=m.group(1) if m else 'en'
head=head.replace('<html lang="en">','<html lang="%s">'%lang)
body='\n'.join(l for l in raw.splitlines() if not l.startswith(('<!--TITLE:','<!--DESC:','<!--LANG:')))
if '<!--LANGSWITCH-->' in body:
  cfg=json.load(open('src/i18n/guide-languages.json')); L=cfg['languages']
  alt=''.join('<link rel="alternate" hreflang="%s" href="%s%s">'%(x['lang'],cfg['base'],x['file']) for x in L)
  alt+='<link rel="alternate" hreflang="x-default" href="%s%s">'%(cfg['base'],L[0]['file'])
  head=head.replace('</head>',alt+'</head>',1)
  nav='<nav class="langs" aria-label="Language">'+''.join('<a href="%s" lang="%s" hreflang="%s"%s>%s</a>'%(x['file'],x['lang'],x['lang'],' aria-current="page"' if x['lang']==lang else '',x['label']) for x in L)+'</nav>'
  body=body.replace('<!--LANGSWITCH-->',nav)
foot='\n<footer>ForeignRiches Capital · GenLayer Clarke testnet validators · open source: <a href="https://github.com/yoyoblair333-wq/clarke-validator-kit">clarke-validator-kit</a> · <a href="https://github.com/yoyoblair333-wq/clarke-network-dashboard">dashboard source</a></footer>\n</div></body></html>\n'
open(out,'w').write(head+body+foot)
PY
done
echo "built app.js?v=$v consensus.js?v=$k contracts.js?v=$q chooser.js?v=$r status.js?v=$u validator.js?v=$vh appeals.js?v=$ap readiness.js?v=$rd autopsy.js?v=$au weather.js?v=$wx stake.js?v=$s site.css?v=$c pages: $(ls src/pages | tr '\n' ' ')"
