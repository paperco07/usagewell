# Known limitations

## Counts

- Only records still on this computer are counted. Some tools delete old records, and usage on other computers or websites is not included, so totals can be lower than your provider's own figures.
- Gemini CLI and OpenCode were tested with invented records only. ccusage describes its Codex, Gemini CLI, and OpenCode support as beta, because those tools still change their record formats.
- Codex totals can be inexact when sessions were forked. See [Forked Codex sessions](#forked-codex-sessions).
- When two Codex sessions sent requests to the same model with exactly equal token counts in the same millisecond, ccusage can count only one of them, without a warning. This does not need a fork.
- A damaged line in a Codex record is skipped without a warning, so its usage is missing.
- Gemini CLI and OpenCode usage recorded without a model name is dropped by ccusage without a warning, so those totals can be too low.
- If a tool did not record one type of token, ccusage reports 0 for it. The app shows a type as unavailable only when the tool never records it.
- "Other" holds tokens a tool counts without a category, mostly reasoning in Gemini CLI and OpenCode. They are included in totals and cost, but not assigned to a model when several models were used that day.
- Usage dated before 2000 or after tomorrow is left out with a warning, because the record is damaged or the clock was wrong.
- Gemini CLI does not record cache writes.

## Forked Codex sessions

When you fork a Codex session, or Codex starts a subagent from it, Codex can copy the earlier requests into the new record. Each copied request should count once. In ordinary cases it does, even when the original record was deleted. The exceptions are below. A *turn id* is the label Codex gives each of your messages together with its answer.

**The original record was deleted**

| Situation | Effect on the Codex total | Warning |
| --- | --- | --- |
| Nothing proves that a request is a copy: turn ids are missing, a record is damaged, copying paused for over a second, or ccusage would confuse the copy with another request of equal token counts | Can be too high | Yes, except in the next three rows |
| Turn ids are missing, and the copy was written with new running totals | Can be too high | No |
| A Codex version gave copied requests new turn ids, and two or more forks remain. We know of no version that does | Too high | No |
| The deleted original was itself a fork, and a subagent's copy paused for over a second and does not name that earlier session | Can be too high | No |
| Two forks each sent a request with equal token counts within a second of the copy, without the line that starts its turn | Too low | No |
| A newer Codex version marked the copied usage as belonging to the deleted session, and the fork has sent a request of its own | Left out, like any deleted record | No |

**The original record still exists**

| Situation | Effect on the Codex total | Warning |
| --- | --- | --- |
| A record is damaged | Can be too high | No |
| The copy is not an unbroken part from the start or end of the original, or the computer's clock was set back. We do not know whether Codex writes such partial copies | Can be too high | No |
| The first new requests of a fork or subagent have exactly the token counts of requests at the start or end of the original, or of those that followed the point it was forked from | Too low | No |

- **How copies are recognized.** When the original still exists, ccusage compares token counts only. When it was deleted, Usagewell compares the turn ids that Codex writes. Equal token counts alone are never enough, because that would lose real requests.
- **What this relies on.** Copies must keep the turn ids of the original. They did in all 9 real forks with copied history that we checked, from Codex 0.165 to 0.180. Other versions may differ. Forks whose original was deleted were tested with invented records only.
- **Dates.** Usage known only from a copy may be listed on the day of the fork.
- **Where warnings appear.** Under **Data sources** in the app, and beside the reports in the command line. Exported files and cards do not contain them, so check there before you rely on an export.

## Cost

- Cost is an estimate at published API prices, never what you paid. Subscriptions, discounts, credits, and taxes are not known.
- Prices come from the list inside ccusage and change only with a new release.
- Costs stored by the tools themselves are ignored, so every figure is calculated the same way.

## Models

- Some Codex records have no model name, or an internal label instead. ccusage then assumes a model to set a price. The app does not show the assumed name. This usage is listed as "Not attributed to a model", with an approximate cost.
- ccusage does not always say whether it assumed a name. When a recorded name could also be an assumed one for that date, it is hidden too. Days with both kinds are separated for the 60 most recent such days; on older ones, every name in doubt is hidden.
- Old Kimi records may be listed under the model in Kimi's current settings, because ccusage assumes it without a mark.
- Folders, servers, and account names in front of a model name are removed. Of what stood behind them, only the publicly known words of a model with a version or variant are shown, with numbers only as a version or date. `/models/llama-3-custom` becomes `llama-3`, so different local models can be listed as one. A local model without such words is shown as "Unknown model".
- A name that can be a server address is hidden, even if it starts like a model: `gpt-5.home.example`, `llama3:11434`. This includes any number up to 65535 after a colon, unless it is a single digit behind a public name (`qwen3-coder:2`), Amazon's revision `:0` behind a known maker and model (`amazon.nova-pro-v1:0`), or possibly a release date (`deepseek-r1:0528`), and any dot that does not belong to a version number, a known maker, or a file type. A few real models with unusual names are hidden too.
- A private name you gave a model yourself stays visible when it stands alone, directly follows a public service (`ollama/avery`), is added to a public name (`avery-llama-3`, `llama3:8b-avery`, `Gemma Pro Smith`), or has only a version, file type, or common tag after it (`avery.gguf`, `avery:latest`). A computer name without a dot, port, or slashes, such as `llama3-avery` or `gpt-5.1-avery-example-com`, cannot be told apart from these. Check exports and cards that include models before you share them.

## Projects

- Only Claude Code usage can be split by project.
- Claude Code stores folder names with slashes, spaces, and dots replaced by dashes. The original path cannot be recovered, so the stored name is shown.
- User folders are removed from project names, including WSL and network ones in their usual places. If a user folder is somewhere unusual, its name stays visible in the app and in exports that include projects. If your account name contains spaces, dots, or dashes and the records come from another computer or account, part of it can remain.

## App

- Windows 10 and 11, 64-bit only. Tested on Windows 11; Windows 10 is untested. The code avoids Windows-only choices, but macOS and Linux are untested and the engine is refused there until its checksum is added.
- The installer is not code-signed, so Windows shows a warning.
- There are no automatic updates.
- The installed app takes about 320 MB, mostly the Electron runtime.
- Figures update when you open the app, choose **Refresh**, or return to it on a later day. Cards do not update themselves.
- In PowerShell and Command Prompt, characters such as `&` and quotes in a card title can be misread by Windows. Set such titles in the desktop app.
- Tool filters and window size are not remembered.
- In the smallest window (900 by 600), wide tables scroll sideways and the card preview scrolls away while you change options.
