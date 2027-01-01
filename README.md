# Usagewell

See how many tokens your AI coding tools use, on your own computer. A desktop dashboard, a command-line tool, and statistics cards for your GitHub profile. Free, open source, no account.

![Dashboard with daily token usage, totals, and an API-equivalent estimate](docs/images/dashboard.png)

*All images show invented demo data.*

- **Tools:** Claude Code, Codex, Gemini CLI, and OpenCode, plus others that [ccusage](https://github.com/ccusage/ccusage) can read
- **History:** daily, weekly, monthly, and all time
- **Breakdowns:** by tool, model, and model provider, and by project for Claude Code
- **Exports:** JSON, CSV, and SVG cards
- **Private:** everything is read and calculated on your computer. The app makes no network requests.

## Install

Windows 10 or 11, 64-bit.

1. Download `Usagewell-Setup-0.1.0.exe` from the Releases page and run it. It installs for your user only and needs no administrator rights.
2. Usagewell opens when setup is done. Later, open it from the Start menu.

The installer is not code-signed, so Windows may show "Windows protected your PC". First compare the file's SHA-256 with the one on the release page (`Get-FileHash .\Usagewell-Setup-0.1.0.exe`), then choose **More info** and **Run anyway**.

To remove it, use Windows **Settings > Apps > Installed apps**. Your AI tools' records are not touched. Updating, the zip version, and building it yourself: [docs/INSTALL.md](docs/INSTALL.md).

## The cost figure is not your bill

Usagewell shows an **API-equivalent estimate**: what the same tokens would cost at published pay-as-you-go API prices. If you pay for a subscription, such as a monthly plan, you did not pay this amount. Usagewell cannot see what you paid and never shows a figure for it.

- **Unavailable** means no price is known for the model. It does not mean free.
- **≥** means some of the usage has no known price, so the real estimate would be higher.
- Prices are built into each release and are not updated online, so very new models may have no price yet.

## Command line

The installer adds `usagewell` to new terminal windows. If another program already uses that command, setup leaves it out and changes nothing of the other program.

```text
usagewell                          Summary of the last 30 days
usagewell daily --range 7d         Also: weekly, monthly
usagewell all                      All-time total
usagewell models --tool codex      Also: providers, tools, projects
usagewell sources                  What was found on this computer
usagewell export -o usage.csv      Or .json
usagewell card -o card.svg --theme dark --layout wide
usagewell help card
```

Add `--json` to any report for scripts.

## GitHub profile card

![Example statistics card](docs/images/card.svg)

1. Open **Stats card**, choose a layout, theme, and statistics, and check the list under **This card makes public**.
2. Save the SVG and upload it to the repository named after your GitHub username.
3. Paste the copied Markdown line into that repository's `README.md`.

A card is a snapshot. Save and upload it again to update it. It contains only the statistics you select: no project names, paths, or prompts. Model names are included unless you turn off **Model breakdown** and leave **Top model** off. Check them first: a private name you gave a model yourself can [remain visible](docs/LIMITATIONS.md#models). Cost is off unless you turn it on.

## What each tool supports

| | Claude Code | Codex | Gemini CLI | OpenCode |
| --- | --- | --- | --- | --- |
| Input, output, cache read | Yes | Yes | Yes | Yes |
| Cache write | Yes | Yes | Unavailable | Yes |
| Reasoning tokens | In output | In output | Shown as "Other" | Shown as "Other" |
| Usage by project | Yes | Unavailable | Unavailable | Unavailable |
| Cost estimate | Yes | Yes | Yes | Yes |
| Checked with | Real and synthetic records | Real and synthetic records | Synthetic records only | Synthetic records only |

Other tools that ccusage supports appear when their records are found. They have not been tested individually here.

**How complete are the figures?** Usagewell can only count what is still recorded on this computer, and it relies on ccusage to read it. When Usagewell notices damaged or doubtful records, it says so under **Data sources**. Some gaps cannot be noticed: for example, ccusage reports 0 for a token count that a tool left out, and skips Gemini CLI and OpenCode usage without a model name. Codex totals can also be inexact when sessions were [forked](docs/LIMITATIONS.md#forked-codex-sessions), which means continued as a copy. See [known limitations](docs/LIMITATIONS.md).

## Privacy

Usagewell reads the records your tools already keep. It does not change them, show prompts or code, or send anything anywhere, and it turns off the usage ping in ccusage. Details: [docs/PRIVACY.md](docs/PRIVACY.md). You can [check these promises yourself](docs/VERIFICATION.md).

## Develop

Node.js 22.15 or later.

```text
npm ci
npm test
node scripts/build-demo-home.js demo-home     # Invented records to work with
$env:USAGEWELL_DATA_HOME = 'demo-home'        # PowerShell: use the invented records
npm start                                     # Start the app
npm run pack:win                              # Build the installer into dist/
```

[Installing](docs/INSTALL.md) · [Contributing](CONTRIBUTING.md) · [Adding a provider](docs/PROVIDERS.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE). Usage records are read by [ccusage](https://github.com/ccusage/ccusage) by ryoppippi, also MIT. See [third-party notices](THIRD_PARTY_NOTICES.md). Usagewell is not affiliated with the makers of the tools it reads.
