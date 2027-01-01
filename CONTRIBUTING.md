# Contributing

Bug reports, fixes, and provider support are welcome. For larger changes, open an issue first.

- **Never include real usage records**, screenshots of them, or private paths in issues, tests, or commits. Use `scripts/build-demo-home.js` or `test/fixtures/build-home.js`.
- Run `npm test`. For interface changes, also run `node scripts/screenshot.js <folder> flow`, `loading`, `keyboard`, and `demo` with `USAGEWELL_DATA_HOME` set to demo data, and look at the images.
- For changes to counting, run `npm run verify` and `npm run verify:raw`. They compare totals on your computer with ccusage and with a direct count of the logs. Share only whether they matched.
- For changes to privacy, networking, or setup, run the checks in [docs/VERIFICATION.md](docs/VERIFICATION.md).
- Show missing information as unavailable, never as zero.
- Discuss new dependencies first. The app ships with one: ccusage.

| Folder | Contents |
| --- | --- |
| `src/core` | Engine, providers, totals, exports. `aggregate`, `format`, `catalog`, and `export` also run in the desktop page. |
| `src/cards` | Card data and SVG drawing |
| `src/cli`, `src/desktop` | The two interfaces |

To add a tool, read [docs/PROVIDERS.md](docs/PROVIDERS.md).

**Updating ccusage:** change the exact version in `package.json`, and `CCUSAGE_VERSION` and `BINARY_SHA256` in `src/core/ccusage.js`. Check the package with `npm audit signatures`, run all tests and both verify commands, and update `THIRD_PARTY_NOTICES.md`. Then compare the date table for `codex-auto-review` in ccusage's `parser/model.rs` with `REVIEW_MODELS` in `src/core/providers/ccusage.js`. If they differ, guessed names can be shown as recorded ones.

## Renaming the app

1. Change `name` and `cli` in `src/core/brand.js`. The window, reports, cards, setup file, shortcut, and command follow. `name` may contain letters, digits, spaces, dots, and dashes; `cli` lowercase letters, digits, and dashes. **Leave `id` alone:** it names the install and settings folders and registry keys, so a renamed version still replaces the old one.
2. Replace the old name and command in `README.md`, `LICENSE`, `package.json` (`author` only), `docs/`, `test/cards.test.js`, and comments. Make the pictures in `docs/images` again.
3. `USAGEWELL_DATA_HOME`, `window.usagewell`, `app://usagewell`, and the fallback file name in `src/desktop/lib/validate.js` are separate. They can stay, or be replaced everywhere in `src`, `scripts`, `test`, and the docs at once.
4. Run `npm test`, `npm run pack:win`, and the setup check below.

## Checking setup

Run `scripts/test-install.ps1 -DemoHome <demo folder>`, then again with `-Foreign same-place` and `-Foreign on-path`. The last two create files of an imaginary other product with the same name and confirm that setup and removal leave them alone. The script stops if the app, or anything with its name, is already there.

Setup adds the command only when no other program on PATH has that name. Otherwise it leaves the command out and finishes normally. The launcher is then still in the install folder, under `resources`. If another program with that name is installed later, whichever folder comes first on PATH wins. Setup creates no desktop icon, because it would replace another product's icon with the same name.
