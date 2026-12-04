# Clarke validator field guide: translations

The field guide ([guide.html](https://yoyoblair333-wq.github.io/clarke-network-dashboard/guide.html)) is available in six more languages for GenLayer's non-English operator community:

| Language | Page | `lang` / `hreflang` |
|---|---|---|
| Simplified Chinese | [guide-zh.html](https://yoyoblair333-wq.github.io/clarke-network-dashboard/guide-zh.html) | `zh-Hans` |
| Vietnamese | [guide-vi.html](https://yoyoblair333-wq.github.io/clarke-network-dashboard/guide-vi.html) | `vi` |
| Turkish | [guide-tr.html](https://yoyoblair333-wq.github.io/clarke-network-dashboard/guide-tr.html) | `tr` |
| Russian | [guide-ru.html](https://yoyoblair333-wq.github.io/clarke-network-dashboard/guide-ru.html) | `ru` |
| Spanish | [guide-es.html](https://yoyoblair333-wq.github.io/clarke-network-dashboard/guide-es.html) | `es` |
| Indonesian | [guide-id.html](https://yoyoblair333-wq.github.io/clarke-network-dashboard/guide-id.html) | `id` |

**Status: AI-assisted translations (Claude). No native speaker has reviewed them yet.** See "Native-speaker review wanted" below.

## What is translated

- **Sections 1–12:** the whole English field guide, from `src/pages/guide.html` at commit `aff5921` (2026-12-02).
- **Sections 13–14 (translations only):** a short "getting into your server" and "common errors, step by step" appendix condensed from the clarke-validator-kit's `docs/TROUBLESHOOTING.md` (`0732be1`) and `docs/FAQ.md` (`2e400e6`), both 2026-12-02. The English text of that appendix is `src/i18n/troubleshooting.en.html`. It is not published as its own page, because the English guide already links to those two files.

Each translated page opens with a note giving the English source commit and date, a link back to the English guide, the "not yet reviewed by a native speaker" warning, and a reminder that numbers keep English formatting (`42,000` = forty-two thousand). That reminder matters for the five languages that use a comma as the decimal separator, where `42,000 GEN` could otherwise be misread as 42 GEN, which is the delegator minimum.

## How it is built

- Sources: `src/pages/guide-<lang>.html`, built by the normal `./build.sh` loop like every other static page.
- `<!--LANG: xx-->` in a page sets `<html lang="xx">`. Pages without it stay `lang="en"`.
- `<!--LANGSWITCH-->` in a page inserts the language switcher there, and adds `<link rel="alternate" hreflang="…">` for all seven pages plus `x-default` (English) to the `<head>`. The language list and the site base URL live in `src/i18n/guide-languages.json`.
- The English guide has the switcher too. Its content is otherwise unchanged.

## Rules the translations follow

- **Code is never translated.** Every `<pre>` block and inline `<code>` span is byte-identical to the English, including placeholders such as `<VALIDATOR_WALLET>`, the example values in `set-identity`, and the comments inside the section 6 code block. Where that leaves English text that readers need to understand, a short line *outside* the code explains it (the section 6 comments, "replace your-long-random-topic", "replace the quoted values").
- **Numbers, addresses, paths, ports and URLs are unchanged**, including `42,000`, `0x711d…ffce2`, `9151`, `v0.6.1`, chain ID `4221`.
- **Product and protocol names stay in English:** GenLayer, Clarke, GenVM, Intelligent Contract, Conduit, Hetzner, MetaMask, ntfy, Docker, systemd.
- **Text the operator sees on screen stays in English**, because that is what they will search for: error messages ("REMOTE HOST IDENTIFICATION HAS CHANGED", "GenVM internal error", "interpreter path is stale"), Docker's *unhealthy*, and UI paths (app.conduit.xyz → Nodes → Create API key; Hetzner: project → server → Console).
- **The wallet roles keep their English names**, with a local gloss the first time: Owner, Operator, validator wallet. They match the CLI account names (`--name owner`, `--name operator`) and the GenLayer docs.

Terminology chosen (community usage as best we could tell; this is one of the things native reviewers should check):

| English | zh-Hans | vi | tr | ru | es | id |
|---|---|---|---|---|---|---|
| validator | 验证者 | validator | validatör | валидатор | validador | validator |
| delegator | 委托人 | người ủy thác | delegatör | делегатор | delegador | delegator |
| stake / self-stake | 质押 / 自质押 | stake / tự stake | stake / öz stake | стейк / собственный стейк | stake / stake propio | stake / self-stake |
| node | 节点 | node | node | нода | nodo | node |
| keystore | keystore | keystore | keystore | keystore | keystore | keystore |
| seed phrase | 助记词 | seed phrase (cụm từ khôi phục) | seed phrase (kurtarma kelimeleri) | сид-фраза | frase semilla | seed phrase |
| watchdog | 看门狗 | watchdog | watchdog | watchdog (сторож) | watchdog | watchdog |
| symlink | 符号链接 | symlink | sembolik bağlantı | симлинк | enlace simbólico | symlink |

## Automated checks

`test/translations.test.mjs` runs with `npm test` (45 tests across all pages). For each translation it checks:

1. All 13 code blocks are byte-identical to the English reference (guide.html + troubleshooting.en.html), in the same order.
2. All inline code spans are identical as a set, both overall and within each section.
3. The numbers in the prose (code removed) match the English, section by section, including the intro.
4. The same 14 section ids appear in the same order, every external and relative link matches the English, and every `#anchor` resolves.
5. Product names and on-screen English strings (listed above) are present.
6. The built page in `docs/` has the right `<html lang>`, all seven hreflang links plus `x-default`, the switcher with the current page marked, and no leftover build markers.

It also checks that the English guide has the switcher and hreflang links, and that other pages still get `lang="en"` and no switcher. A mutation run (changing `42000gen` to `4200gen`, adding a space inside one `<code>`, and changing "46" to "48" in the Russian prose) made the code-block, code-span and number tests fail as expected.

## Back-translation check (2026-12-03)

Method: each translation was read section by section and translated back into English, then compared for meaning against the English source. **This was done by the same AI that produced the translations, so it catches drift and omissions but is not independent.** It does not replace native review.

| Language | Drift found and fixed | Result |
|---|---|---|
| zh-Hans | Section 5: "the consensus address" had become "consensus *contract* address" (共识合约地址). Changed to 共识地址. Lede: month written as 12 月 added a number not in the English, so it is now 十二月. | Meaning matches after fixes |
| vi | Section 5: same "consensus contract address" addition. Changed to *địa chỉ đồng thuận*. Lede month changed from *tháng 12* to *tháng Mười Hai* for the same reason as Chinese. | Meaning matches after fixes |
| tr | None found. Back-translation of section 1 heading reads "the four addresses you will encounter", which matches. | Meaning matches |
| ru | Intro: "every error box" back-translated as "every error in frames"; reworded to *в выделенных блоках* ("in the highlighted blocks"). | Meaning matches after fix |
| es | Translator note: *manda la versión en inglés* is colloquial; changed to *prevalece* ("the English version prevails"). | Meaning matches after fix |
| id | None found. | Meaning matches |

Small, deliberate differences from the English, the same in every language:

- Section 2 heading: "Rent a server" in vi and ru (*Thuê*, *Арендуйте*) for "Get a server", which is the natural phrasing there.
- Section 3: "paste the `.pub` file" is rendered as "paste the *contents* of the `.pub` file", which is what the reader actually does.
- Section 6: a line explains the four English comments in the code block.
- Sections 9 and 10: one clause each telling the reader to replace the placeholder topic and the quoted values.
- Links to English-only documents carry "(English)".
- Section 7: "the chain's view of you" is rendered as "how the chain sees you / your validator".

Passages that were hard to translate, and where reviewers should look first:

- **Numbers with thousands separators** (`42,000`): kept in English format by rule, so the top note explains them. A reviewer may prefer local formatting; if so, the number test and the rule would need to change together.
- **"Owner" / "Operator"**: there is no settled community term in several languages; we kept the English role names with a gloss.
- **Comments inside code blocks** (section 6) stay English by rule; the gloss line below the block carries the meaning.
- **"stalls"** (section 9, no log output for 15 minutes) and **"silently does nothing"** (section 12 table): easy to over- or under-translate.
- **Turkish suffixes on English names** (node'u, CLI'yı, Operator'ı, Intelligent Contract'lar): the apostrophe convention is standard, but the vowel harmony on English loanwords should be checked.
- **Russian "нода" vs "узел"**: we used the community's informal "нода".
- **Vietnamese and Indonesian** keep many English crypto terms (stake, node, validator, keystore), which matches what we see in those communities but may read as too English to some.

## Native-speaker review wanted

These pages have **not** been reviewed by a native speaker. If you read one of these languages and run (or want to run) a Clarke validator, please help:

1. Read your language's page next to the English guide.
2. Open an issue at <https://github.com/yoyoblair333-wq/clarke-network-dashboard/issues> titled `guide-<lang>: review`, or send a PR against `src/pages/guide-<lang>.html`.
3. Flag anything that is wrong, unclear, unnatural, or uses a term your community wouldn't use. The terminology table above is the most useful place to start.
4. Please do not change anything inside `<code>` or `<pre>`: `npm test` will fail if you do.

When a native review is done, record it here with the reviewer's handle, the date and the commit reviewed.

| Language | Native review |
|---|---|
| zh-Hans | not yet |
| vi | not yet |
| tr | not yet |
| ru | not yet |
| es | not yet |
| id | not yet |

## Updating after the English guide changes

1. Edit `src/pages/guide.html` (or `src/i18n/troubleshooting.en.html` for sections 13–14).
2. Run `npm test`. Any code, number or link change you made in English now fails for every translation, which shows exactly what to carry over.
3. Update each `src/pages/guide-<lang>.html`, and update the source commit and date in its top note and in this file.
4. Run `./build.sh` and `npm test` again.
