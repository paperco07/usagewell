# Privacy

**Read.** The app starts ccusage, which reads the usage records your AI coding tools keep in your user folder. Those files also contain conversations. ccusage returns only dates, model names, token counts, estimated costs, and Claude Code project folder names. The app never asks for or shows conversation text, and does not change usage records. When a tool keeps its records in a SQLite database, as OpenCode does, SQLite can create two small helper files (`-wal` and `-shm`) next to it while reading. They are a normal part of the database, hold no new data, and can stay there afterwards.

When the original of a forked Codex session is missing, the app also reads the Codex records itself. It uses only session and turn ids, times, model names, settings, and token counts. It then writes a temporary replacement to your temporary folder, so that the copied usage is counted once. The replacement holds session ids, times, model names, the speed setting, and token counts, never conversation text, and is deleted right after the reading. If the app is ended by force at that moment, the file stays in your temporary folder (`usage-forks-...`) until Windows or you clear it.

**Stored.** One settings file with your theme, text size, date range, grouping, and card design. The built-in browser part (Chromium) keeps its own working files in the same folder. Usage figures stay in memory and are gone when you close the app. Uninstalling removes the whole folder. With the zip version, [delete it yourself](INSTALL.md#remove).

**Sent.** Nothing. There is no telemetry, update check, or account. The desktop window cannot reach the network. ccusage normally sends an anonymous daily ping and downloads prices; the app turns both off every time it runs it.

**Exports.** Files are created only when you save them.

- **Cards** contain only the statistics you select, listed next to the preview. Never project names, paths, or prompts. A model breakdown or an activity chart does reveal which models you use and when, so check the list before publishing.
- **JSON and CSV** leave out project names unless you include them. Project names can identify clients or private work.
- **Model names** are cleaned before they are shown or exported. Folders, servers, and account names in front of a model are removed, and of what is left only publicly known words are kept. A name that can itself be a server address is shown as "Unknown model". A private name that you gave a model yourself can remain; see [known limitations](LIMITATIONS.md#models).

**Engine check.** ccusage is pinned to one version. Before every run, the app compares it with a checksum in the source code and refuses to start a changed file.
