# Changelog

## 0.1.0

First release, for Windows 10 and 11 (64-bit).

**Included**

- Desktop dashboard with daily, weekly, monthly, and all-time usage, by tool, model, and model provider, and by project for Claude Code
- Command-line tool `usagewell`, with JSON output
- Statistics cards (SVG) for a GitHub profile, and exports to JSON and CSV
- Claude Code, Codex, Gemini CLI, and OpenCode, and other tools that ccusage 20.1.7 can read
- API-equivalent cost estimates. They are not what you paid.
- No account, telemetry, or network requests

**Good to know**

- The installer is not code-signed, and there are no automatic updates.
- Gemini CLI and OpenCode were tested with invented records only.
- Codex totals can be inexact when sessions were forked (continued as a copy), in some cases without a warning.
- A private name that you gave a model yourself can appear in exports and cards. Check them before you share them.

All limits: [docs/LIMITATIONS.md](docs/LIMITATIONS.md)
