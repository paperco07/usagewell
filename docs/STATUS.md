# Project status

Last updated: 2027-01-01. Version 0.1.0, the first release. Not yet published.

## Decisions

- The product is named Usagewell. Its working name was OpenUsage, which other projects already use.
- Electron, plain JavaScript modules, no UI framework or bundler. Windows first.
- ccusage 20.1.7 reads the records. Its program file is pinned by SHA-256 and always runs offline.
- When the original of a forked Codex session was deleted, requests are the same only when their turn ids say so, never because of equal token counts. What cannot be proven stays counted, usually with a warning. The exceptions are in `docs/LIMITATIONS.md`.
- A smaller rewrite of the fork repair was tried in review and not adopted: it lost requests in 2 of 300 deliberately damaged cases.
- Model names are kept only when they look public, and a name that ccusage assumed for a Codex record is never shown.
- Costs are always recalculated from published API prices. Costs stored in records are ignored.
- MIT license. No servers, accounts, telemetry, or paid services.

## Evidence

| Check | Result | How to repeat |
| --- | --- | --- |
| Automated tests | 266 pass, 0 fail | `npm test` |
| Hand-calculated totals | 5 of the 266 | `test/manual-totals.test.js` |
| Real Claude Code and Codex records against ccusage | 0 mismatches | `npm run verify` |
| Real Claude Code and Codex records against a separate count of the raw files | 0 difference | `npm run verify:raw` |
| Desktop app driven live on demo data | all checks pass | `node scripts/screenshot.js <folder> demo`, then `loading`, `flow`, `empty`, `error`, `edge` |
| Keyboard at the same 22 combinations, with real key presses | 0 findings | `node scripts/screenshot.js <folder> keyboard` |
| The promises, on the packaged app | all pass | `docs/VERIFICATION.md` |
| Layout at 22 combinations of window size, scaling, and text size, both themes | 0 findings (the old interface: 722 at 20) | `node scripts/screenshot.js <folder> matrix` |
| Cards in a GitHub-style README, 4 layouts, light, dark, and automatic themes, desktop and phone width | all load, nothing blocked | manual, see "Not tested" |
| Install, upgrade, use, and removal on Windows 11 | 24 of 24 pass, in each of 3 runs | `scripts/test-install.ps1`, then with `-Foreign same-place` and `-Foreign on-path` |

The SHA-256 of each release file is on the release page.

## Not tested

- Gemini CLI and OpenCode with real records. Both are tested with synthetic records only.
- Tools other than those four.
- Real forked Codex sessions whose original was deleted. All fork tests use invented records.
- Screen readers, the native save window, Windows PowerShell 5.1, Windows 10, and a computer that never had developer tools.
- Cards on github.com itself. They were checked locally with GitHub's stylesheet, GitHub's own HTML for the Markdown lines, and the security headers it sends for SVG files.
- Setup on accounts with unusual names, with PowerShell blocked by policy, or with the user programs folder moved. The command-line launcher expects the standard folder.
- Real Windows high contrast (emulated only).
- Prices, other than through hand-calculated examples and ccusage.

## Open

- Name check on 2027-01-01: no product, package, domain, or GitHub account named Usagewell was found. Trademark registers could not be searched, so this is not a trademark clearance.
- No test covers the message a copied uninstaller shows while the app is open. It was checked once on screen, on an earlier build; the steps are in `docs/VERIFICATION.md`.
- The installer is not signed, so Windows may warn before running it.
- Development-only packages have 8 known advisories (through electron-builder). None are in the installed app.
