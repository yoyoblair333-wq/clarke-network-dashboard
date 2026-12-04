// Checks the translated validator guides (src/pages/guide-<lang>.html) against the English source.
// The English reference is src/pages/guide.html followed by src/i18n/troubleshooting.en.html
// (sections 13-14, which the translations carry but the English guide links out to).
// Run: npm test   (needs a prior ./build.sh for the docs/ checks)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const CFG = JSON.parse(read('src/i18n/guide-languages.json'));
const TRANSLATIONS = CFG.languages.filter((l) => l.lang !== 'en');

/** Drop build markers, HTML comments and the translator's note, which are not part of the translated content. */
function content(html) {
  return html
    .split('\n').filter((l) => !/^<!--(TITLE|DESC|LANG):/.test(l)).join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<div class="card note i18n-note">[\s\S]*?<\/div>/g, '');
}
const ENGLISH = content(read('src/pages/guide.html')) + '\n' + content(read('src/i18n/troubleshooting.en.html'));

const preBlocks = (h) => [...h.matchAll(/<pre><code>([\s\S]*?)<\/code><\/pre>/g)].map((m) => m[1]);
const codeSpans = (h) => [...h.matchAll(/<code>([\s\S]*?)<\/code>/g)].map((m) => m[1]);
const sorted = (a) => [...a].sort();
const h2ids = (h) => [...h.matchAll(/<h2 id="([^"]+)"/g)].map((m) => m[1]);
/** Content of each h2 section, keyed by id. */
function sections(h) {
  const out = {};
  const parts = h.split(/(?=<h2 id=")/);
  out._intro = parts[0];
  for (const p of parts) { const m = p.match(/^<h2 id="([^"]+)"/); if (m) out[m[1]] = p; }
  return out;
}
/** Numbers in the prose (code removed), e.g. 42,000 / 22.04 / 0.6.1 / 4221. */
const proseNumbers = (h) => (h.replace(/<code>[\s\S]*?<\/code>/g, ' ').replace(/<[^>]+>/g, ' ').match(/\d+(?:[.,]\d+)*/g) || []);
const hrefs = (h) => [...h.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
const ids = (h) => new Set([...h.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
// English strings an operator will see on screen or in a UI: they must stay untranslated.
const LITERALS = ['GenLayer', 'Clarke', 'GenVM', 'Intelligent Contract', 'REMOTE HOST IDENTIFICATION HAS CHANGED',
  'UNPROTECTED PRIVATE KEY FILE', 'GenVM internal error', 'app.conduit.xyz → Nodes → Create API key',
  'project → server → Console', 'interpreter path is stale', 'unhealthy', 'chain ID 4221', 'Hetzner', 'Conduit', 'MetaMask', 'ntfy'];

test('English reference has the expected shape', () => {
  assert.equal(preBlocks(ENGLISH).length, 13);
  assert.ok(codeSpans(ENGLISH).length > 60);
  assert.deepEqual(h2ids(ENGLISH), ['concepts', 'server', 'wallets', 'join', 'install', 'keys', 'start', 'selfheal', 'alerts', 'identity', 'delegation', 'errors', 'access', 'errors-detail']);
});

for (const { lang, file } of TRANSLATIONS) {
  test(`${file}: exists with the right markers`, () => {
    const raw = read(`src/pages/${file}`);
    assert.match(raw, new RegExp(`^<!--LANG: ${lang}-->$`, 'm'));
    assert.match(raw, /^<!--LANGSWITCH-->$/m);
    assert.match(raw, /class="card note i18n-note"/, 'translator note with source version');
    assert.match(raw, /aff5921/); assert.match(raw, /2026-12-02/);
    assert.match(raw, /<a href="guide.html">/, 'note links back to the English guide');
  });

  test(`${file}: code blocks are byte-identical to the English, in order`, () => {
    assert.deepEqual(preBlocks(content(read(`src/pages/${file}`))), preBlocks(ENGLISH));
  });

  test(`${file}: inline code spans are byte-identical to the English (overall and per section)`, () => {
    const t = content(read(`src/pages/${file}`));
    assert.deepEqual(sorted(codeSpans(t)), sorted(codeSpans(ENGLISH)));
    const S = sections(t), E = sections(ENGLISH);
    assert.deepEqual(h2ids(t), h2ids(ENGLISH), 'same sections in the same order');
    for (const id of Object.keys(E)) assert.deepEqual(sorted(codeSpans(S[id])), sorted(codeSpans(E[id])), `section #${id}`);
  });

  test(`${file}: numbers in the prose match the English`, () => {
    const t = content(read(`src/pages/${file}`));
    const S = sections(t), E = sections(ENGLISH);
    for (const id of Object.keys(E)) assert.deepEqual(sorted(proseNumbers(S[id])), sorted(proseNumbers(E[id])), `section #${id}`);
  });

  test(`${file}: links match the English and anchors resolve`, () => {
    const t = content(read(`src/pages/${file}`));
    const ext = (h) => sorted(hrefs(h).filter((x) => !x.startsWith('#')));
    assert.deepEqual(ext(t), ext(ENGLISH));
    const have = ids(t);
    for (const h of hrefs(t).filter((x) => x.startsWith('#'))) assert.ok(have.has(h.slice(1)), `anchor ${h}`);
  });

  test(`${file}: product names and on-screen English strings are kept`, () => {
    const t = content(read(`src/pages/${file}`));
    for (const s of LITERALS) assert.ok(t.includes(s), `missing "${s}"`);
  });

  test(`docs/${file}: built with lang, hreflang links and the switcher`, () => {
    assert.ok(existsSync(new URL(`docs/${file}`, root)), 'run ./build.sh');
    const d = read(`docs/${file}`);
    assert.match(d, new RegExp(`<html lang="${lang}">`));
    for (const l of CFG.languages) {
      assert.ok(d.includes(`<link rel="alternate" hreflang="${l.lang}" href="${CFG.base}${l.file}">`), `hreflang ${l.lang}`);
      assert.ok(d.includes(`<a href="${l.file}" lang="${l.lang}" hreflang="${l.lang}"`), `switcher ${l.lang}`);
    }
    assert.ok(d.includes(`hreflang="x-default" href="${CFG.base}guide.html"`));
    assert.match(d, new RegExp(`<a href="${file}"[^>]*aria-current="page"`));
    assert.ok(!d.includes('<!--LANG'), 'markers stripped');
  });
}

test('docs/guide.html: English guide has lang="en", hreflang links and the switcher', () => {
  const d = read('docs/guide.html');
  assert.match(d, /<html lang="en">/);
  for (const l of CFG.languages) assert.ok(d.includes(`hreflang="${l.lang}" href="${CFG.base}${l.file}"`), l.lang);
  assert.match(d, /<a href="guide.html"[^>]*aria-current="page"/);
});

test('other built pages keep lang="en" and get no switcher', () => {
  const d = read('docs/diagrams.html');
  assert.match(d, /<html lang="en">/);
  assert.ok(!d.includes('class="langs"'));
});
