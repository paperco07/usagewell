# Verify the promises yourself

For someone who does not trust our word. Each promise has a command, what you should see, and what the result does not prove.

## Before you start

You need Windows 10 or 11, Node.js 22.15 or later, the project folder with its `node_modules`, and a packaged app in `dist/win-unpacked` (from `npm run pack:win`). No administrator rights, internet, or installation are needed, except for the installation test in promise 9.

From any folder:

```text
node <project>\scripts\verify-promises.js 4 --work <a folder you can write to>
```

| Option | Meaning |
| --- | --- |
| `--work <folder>` | Where the check may write. It makes one new folder there and removes it at the end. Default: your temporary folder. The project folder is only read. |
| `--app <folder>` | Another packaged app, such as the unpacked zip. Default: `dist\win-unpacked` |
| `--setup <file>` | Another setup program, for promise 9. Default: the one in `dist` |

The checks make their own invented records. They never read yours. Several can run at the same time. The desktop app opens and closes by itself; leave its windows alone.

**Reading the result.** Every line starts with one of these words:

| Word | Meaning |
| --- | --- |
| `PASS` | Checked, and as promised |
| `FAIL` | Checked, and not as promised |
| `BLOCKED` | This computer did not allow the check, so nothing is known |
| `INFO` | An observation to read, not a verdict |

The exit code is 0 when everything passed, 1 after a `FAIL`, 2 for a wrong command, and 3 when something was blocked.

Where a result could also be empty because the method failed, the check first shows that the method works: the listener, the trace, the network log, the socket watcher, and the comparison of files. Other lines have no such control in the check itself: the permissions, the objects in the page, the rights that Windows gives, and the switches in the program file. For the permissions and the rights we broke copies of the app on purpose, and the check then failed.

**In a sandbox.** These are signs of the sandbox, not of the app:

| You see | Cause |
| --- | --- |
| `BLOCKED the desktop app did not open` | No windows or no child processes allowed. Chromium also needs to start its own sandbox. |
| `BLOCKED the socket watcher could not start` | Windows PowerShell or its `Add-Type` command is not allowed |
| `BLOCKED ... EPERM` or `EACCES` | A folder or a local port is not allowed. Use `--work`. |
| `FAIL` with `spawn EPERM` in the text | Starting a program is not allowed |
| `INFO Could not remove ...` | A program still held a file. Delete that folder yourself. |

## The ten promises

They hold within the [known limitations](LIMITATIONS.md). Promises 1 and 2 depend on what the tools wrote down and on what ccusage reports.

| # | Promise | Command | Time |
| --- | --- | --- | --- |
| 1 | Token totals match the records. Copied usage is counted once, or a warning says that it may not be, except in the cases marked "No" under [forked sessions](LIMITATIONS.md#forked-codex-sessions) | `node --test test/manual-totals.test.js test/codex-forks.test.js` | 1 minute |
| 2 | Information that Usagewell knows to be missing is shown as unavailable, not as zero or a guess | `node --test --test-name-pattern="cost\|tokens\|guess\|Codex\|names\|unavailable" test/*.test.js` | 1 minute |
| 3 | Cost is always called an API-equivalent estimate | `node --test --test-name-pattern="estimate" test/*.test.js` | half a minute |
| 4 | Nothing is sent anywhere | `node scripts/verify-promises.js 4` | 1 minute |
| 5 | The records of the tools are never changed | `node scripts/verify-promises.js 5` | 1 minute |
| 6 | Exports and cards hold only what was selected | `node --test --test-name-pattern="privacy\|exports\|public list\|hiding dates\|usernames" test/*.test.js` | half a minute |
| 7 | A changed ccusage program is refused | `node scripts/verify-promises.js 7` | half a minute |
| 8 | The desktop page is isolated | `node scripts/verify-promises.js 8` | 1 to 2 minutes |
| 9 | Setup and removal touch nothing of another product | `node scripts/verify-promises.js 9` | 15 seconds |
| 10 | The app works by keyboard, at every supported size | `node scripts/screenshot.js <folder> keyboard` | 3 minutes |

### 1. Token totals are right

```text
node --test test/manual-totals.test.js test/codex-forks.test.js
```

Expected: `fail 0`. The first file compares the app with totals and prices calculated by hand; the arithmetic is written beside each record, so you can redo it. The second builds forked Codex sessions with and without their original record, including two forks of a deleted session that each send a request with equal counts. It also makes 125 random families of forks, in which some sessions are deleted, and compares the result with a truth that does not depend on counts, times, or ids. To try others:

```text
$env:FORK_TREES = '1000-1500'
node --test --test-name-pattern="random families" test/codex-forks.test.js
```

To check one case yourself, make a home folder with one Claude Code record, such as `<folder>\.claude\projects\C--demo\a.jsonl`:

```text
{"type":"assistant","timestamp":"2026-03-10T12:00:00.000Z","sessionId":"s1","requestId":"r1","message":{"id":"m1","model":"claude-sonnet-4-5-20250929","usage":{"input_tokens":1000,"output_tokens":200,"cache_read_input_tokens":3000,"cache_creation_input_tokens":400}}}
```

Copy the line into a second file in the same folder, so that the request is recorded twice. In PowerShell:

```text
$env:USAGEWELL_DATA_HOME = '<folder>'
node src/cli/main.js models --range all --json
```

Expected: 1000 input, 200 output, 3000 cache read, 400 cache write, 4600 in total, not 9200. The cost is $0.0084: 1000 × $3, 200 × $15, 3000 × $0.30, and 400 × $3.75, each per million tokens.

With your own records, remove that variable first (`Remove-Item Env:USAGEWELL_DATA_HOME`):

```text
npm run verify
npm run verify:raw
```

`verify` compares every view with ccusage. `verify:raw` counts the Claude Code and Codex logs with separate code that shares no counting code with the app, and prints `PASS` or `FAIL`. Both print totals, so share only whether they matched. `verify:raw` can print `FAIL` although the app follows its documented limits: when a Codex record is damaged or lacks turn ids, or when ccusage leaves out a request because its counts equal another's.

What it does not prove: that the tools recorded everything, or that published prices are still current. Gemini CLI and OpenCode are checked with invented records only. The forks that cannot be resolved are described in [known limitations](LIMITATIONS.md#forked-codex-sessions).

### 2. Missing information is shown as unavailable

```text
node --test --test-name-pattern="cost|tokens|guess|Codex|names|unavailable" test/*.test.js
```

Expected: `fail 0`. The tests give the app reports with a cost or token count left out, Codex records without a model, and models without a price. They then look at the rows, exports, cards, and command output.

To see it, save a Codex session without a model as `<folder>\.codex\sessions\2026\03\10\rollout-a.jsonl`:

```text
{"timestamp":"2026-03-10T12:00:00.000Z","type":"session_meta","payload":{"id":"a"}}
{"timestamp":"2026-03-10T12:00:01.000Z","type":"event_msg","payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":1000,"cached_input_tokens":0,"output_tokens":100,"reasoning_output_tokens":0,"total_tokens":1100},"total_token_usage":{"input_tokens":1000,"cached_input_tokens":0,"output_tokens":100,"reasoning_output_tokens":0,"total_tokens":1100}}}}
```

Then run `node src/cli/main.js models --tool codex --range all` with `USAGEWELL_DATA_HOME` set as above. Expected: 1,100 tokens under "Not attributed to a model" with an estimated cost, and no `gpt-5` anywhere.

What it does not prove: ccusage writes 0 when a tool leaves out one type of token, and the app cannot tell that from a real 0. See [known limitations](LIMITATIONS.md).

### 3. Cost is always called an estimate

```text
node --test --test-name-pattern="estimate" test/*.test.js
```

Expected: `fail 0`. To see it, run each report with invented records and look at every place that shows dollars:

```text
node scripts/build-demo-home.js <new demo folder>
$env:USAGEWELL_DATA_HOME = '<demo folder>'
node src/cli/main.js
node src/cli/main.js models
node src/cli/main.js card --range all --output <output folder>\a.svg
npm start
```

Expected: the words "API-equivalent estimate" or "estimate" with every amount, in each view, export, and card.

What it does not prove: whether readers understand the words. That needs people.

### 4. Nothing is sent anywhere

The check runs the command-line tool from source and from the packaged app, then the packaged desktop app. It opens every view, confirms that each one is shown, reads the records again, and waits. Then a script inside the page tries 20 ways to connect. Four independent methods watch:

| Method | Sees |
| --- | --- |
| Socket watcher (`scripts/verify/watch-network.ps1`) | Every TCP and UDP socket that Windows lists for the started programs, including ccusage, about every 15 ms |
| Trace in Node.js, loaded before our code | Every name lookup, TCP connection, and UDP socket that our own JavaScript code makes, however short. It covers the command-line tool from source and packaged, and the desktop app from source. |
| Local listener on 127.0.0.1 | Anything the page sends to it, and any request ccusage makes, because the listener is set as its proxy. It refuses everything, so nothing goes further. |
| Chromium's network log | Requests, name lookups, and connections of the browser part, including its background services |

Expected: all lines `PASS`. These parts prove that the methods work:

- The trace sees a name lookup, a connection, and a UDP socket made for the test, in Node.js and in the packaged program.
- ccusage without our `--offline` switch does ask for `raw.githubusercontent.com` and `models.dev`, and the listener catches it.
- ccusage without our settings would send its daily message. It only prints it here (`CCUSAGE_TELEMETRY_DEBUG`).
- The same 20 attempts from an ordinary page all succeed.

What it does not prove:

- A connection shorter than the time between two looks can be missed by the socket watcher. The check prints how many short ones it caught. The other methods do not depend on time.
- **The trace cannot be loaded into the packaged desktop app**, because that app ignores such switches (promise 8). A name lookup made by its main part would not be seen there. The same code is traced from source.
- The listener is also set as proxy for our own Node.js code, but older Node.js versions ignore that. An `INFO` line says so. The trace works in all of them.
- Name lookups by ccusage go through a Windows service and are not visible per program. ccusage has the listener as its proxy, so it would not need one.
- Only the paths that were used are observed. Other settings or a much longer run could differ.
- An `INFO` line may say that WebRTC opened UDP sockets. Windows does not list where a UDP socket sends. That is why the check also tries to connect two WebRTC ends inside the page. In the app they get no address and cannot connect.
- What Windows itself does when a program starts, such as a reputation check, is outside the app.

To see it with other tools, start the app while Resource Monitor (`resmon`, Network tab) or, as administrator, Wireshark or `pktmon` is running.

### 5. The records of the tools are never changed

The check makes records for Claude Code, Codex, Gemini CLI, and OpenCode. OpenCode is covered as files and as a SQLite database in three states: closed, closed without a write-ahead log, and still open in another program. It notes the content (SHA-256), size, dates, and attributes of every file and folder. Then it runs reports, exports, a card, the desktop app, a refresh, and a save, and compares after each step. It also watches for files that exist only for a moment, and repeats the reports with all records marked read-only.

Expected: all lines `PASS`. Control lines show that one changed character is noticed even with the old date put back, that a changed attribute is noticed, and that a changed or removed write-ahead log is not accepted.

The only change is made by SQLite beside the database, never in it:

| Database | What happens |
| --- | --- |
| Closed, with a write-ahead log (as OpenCode uses) | The first read creates `opencode.db-wal` (0 bytes) and `opencode.db-shm` (32,768 bytes). **Both stay there afterwards.** The date of the `-shm` file and of the folder changes. |
| Closed, without a write-ahead log | Nothing |
| Open in another program | The contents of the existing `-shm` file, which SQLite uses to coordinate readers, can change. The database and its `-wal` file, which holds records, do not. Any change to an existing `-wal` file is a `FAIL`. |

What it does not prove: anything about tools other than these four, or about records that a tool changes at the same moment. The save window belongs to Windows and is answered by the script, in the source version. The last access date is not compared, because reading may change it.

### 6. Exports and cards hold only what was selected

```text
node --test --test-name-pattern="privacy|exports|public list|hiding dates|usernames" test/*.test.js
```

Expected: `fail 0`. One test puts private names into model names in many forms of path, including `local/Profiles/Avery/models/m`, and searches every export, card, and command for them. Another makes paths at random. The tests in `test/privacy-names.test.js` do the same with server addresses that look like models, such as `gpt-5.avery.example:11434` and `//gpt-5.avery.example`.

To check it yourself, change the model in the record of promise 1 to `local/Profiles/Avery/models/m`, save the exports and a card, and search all files for `Avery` and `Profiles`:

```text
node src/cli/main.js export --format json --output <output folder>\a.json
node src/cli/main.js export --format csv --output <output folder>\a.csv
node src/cli/main.js card --range all --output <output folder>\a.svg
node src/cli/main.js models --range all
```

Expected: no result. The model is called "Unknown model". The same holds for `gpt-5.avery.example:11434`.

What it does not prove: the app cannot know that a single word is private. A name you gave a model yourself can remain. The forms are listed in [known limitations](LIMITATIONS.md#models).

### 7. A changed ccusage program is refused

The check copies the app and changes the ccusage program in the copy: once with one byte added, and once with one byte changed, so that the size stays the same. Then it uses it. It does this with the source and the packaged app, on the command line and in the desktop app, and also changes the program while the app is open.

Expected: all lines `PASS`. The control lines ending in `the program itself still runs` show that Windows would have started it, so only our check stops it. The socket watcher confirms that it was never started.

What it does not prove: protection from someone who can already change files in your account. They could also replace the app itself, or swap the file in the moment between check and start. The check protects against damage and mix-ups.

### 8. The desktop page is isolated

The check drives the packaged app and the source over a private pipe. Expected: all lines `PASS`, for:

- no Node.js or Electron objects in the page, and exactly six named functions and values to talk to the app
- reduced rights from Windows for the page's own process (level 0 or 4096; a normal program has 8192)
- only its own files are served; 15 other addresses and tricks give 404, and `file://` is refused
- 12 calls with bad arguments refused, and wrong settings ignored
- 15 permissions denied, including camera, location, and clipboard. Only a clear refusal counts. Any other error, such as a missing camera, is `BLOCKED`.
- no program of the app waits for connections, such as on a debugger port. This uses an ordinary start, because the pipe itself would keep such a port closed. A port opened on purpose is noticed.
- the 20 connection attempts of promise 4, no new window, and no other page. This runs a second time with the content policy switched off, so the second barrier is tested alone.
- the switches in the packaged program file: `NODE_OPTIONS` and `--inspect` are ignored, and only the checked app archive is loaded
- a copy with one changed byte in the archive does not open

What it does not prove:

- The page is driven with Chromium's debugging pipe. Anyone who can start programs in your account can do the same. That is not something the page can do.
- **The archive check covers only the desktop app.** The command-line tool runs the same program file as Node.js, and there Electron does not check the archive. The check prints this as `INFO`.
- Unknown faults in Chromium or Electron.

### 9. Setup and removal touch nothing of another product

**Without installing.** `node scripts/verify-promises.js 9` unpacks the setup program and the removal program inside it, and reads their compiled instructions. It uses the finished file, not our build script. It replaces a name kept in a variable by the last value given before it, and compares every registry change, deletion, copy, move, shortcut, and unpacked file with our own places. Expected: all lines `PASS`, and a list of every registry entry and every deletion. Check that list yourself:

| Entry | Meaning |
| --- | --- |
| A long number such as `025f3244-...` | Our registry name. It is calculated from our id `usage-tracker-45264d39`; the check repeats the calculation. |
| `$INSTDIR` | Our install folder. Setup refuses any other folder (`/D=`). |
| `$SMPROGRAMS\$...`, "if empty" | The Start menu folder noted in our own registry entry. A folder with anything in it stays. |
| `$var... = ...` in removal | Our Start menu shortcut. `customUnInstall` in `build/installer.nsh` sets it. The check fails if the last value is anything else. |
| `$0` | A temporary file or folder of setup itself |
| `...\WindowsApps\usagewell.cmd` | Our command. It is deleted only if its first line has our mark (`removeShim`). |

It also compares the files inside setup with `dist\win-unpacked`, so the results for promises 4, 5, 7, and 8 apply to what setup installs.

What it does not prove: conditions and jumps are not followed, only instructions in the order of the file. A variable changed by a less usual instruction or by a plugin would not be noticed. Folders whose name is known only while it runs are listed as `INFO`. In particular, two instructions close programs by file name. They come from electron-builder, for computers where PowerShell is blocked, and `installer.nsh` skips that part. This case has not been tested on a real computer.

**With a real installation.** Only on a computer where Usagewell is not installed. PowerShell 7, about 2 minutes each, one after another:

```text
node scripts/build-demo-home.js <new demo folder>
scripts/test-install.ps1 -DemoHome <demo folder>
scripts/test-install.ps1 -DemoHome <demo folder> -Foreign same-place
scripts/test-install.ps1 -DemoHome <demo folder> -Foreign on-path
```

It installs, uses, upgrades, and removes the app. With `-Foreign` it first creates an invented product that is also called Usagewell: files, settings, shortcuts, a Start menu folder, a command, four registry entries, and four running programs, two of them in the folder that a copied uninstaller is started from. Expected: all lines `PASS`, and exit code 0. All of that is unchanged, its removal command was never started, and its programs still run. Every run also compares the installed programs, start entries, and shortcuts of all real products before and after.

Without `-Foreign` it also starts a copied uninstaller while Usagewell is open. Nothing may be removed, and with `_?=` it must report exit code 2. (Without `_?=` Windows always gets 0, because the copy hands over to a temporary one.)

One step is by hand, because it is about a message. With Usagewell installed and open, copy its `Uninstall Usagewell.exe` to another folder and start the copy. Confirm the removal. Expected: a message that Usagewell cannot be closed, with **Retry** and **Cancel**. Choose **Cancel**. Usagewell is still open and installed.

The script stops at once if anything it would create already exists, and removes only what it made. If another program updates itself during the test, the last line can fail; it names what changed.

**Watching it.** Process Monitor from Microsoft shows every file and registry access of setup, but needs administrator rights. Filter on the process names `Usagewell-Setup-0.1.0.exe`, `Un_A.exe`, and `old-uninstaller.exe`, and on the operations `RegSetValue`, `RegDeleteKey`, `WriteFile`, and `SetDispositionInformationFile`.

### 10. The app works by keyboard, at every supported size

```text
node scripts/build-demo-home.js <new demo folder>
$env:USAGEWELL_DATA_HOME = '<demo folder>'
node scripts/screenshot.js <output folder> keyboard
```

It opens the app at 22 combinations of window size, Windows scaling, and text size, and presses real keys. In every view, and after a failed refresh, it goes forward and back with Tab. It checks that every control is reached and visible, that focus is never lost, and that everything that scrolls can be scrolled by keyboard. Expected: `0 findings`, and an empty list in `keyboard-report.json`.

By hand: copy `dist\win-unpacked` to another folder and start `Usagewell.exe` there, with `USAGEWELL_DATA_HOME` set to the demo data and the window at its smallest (900 by 600). In the copy, rename `resources\app.asar.unpacked\node_modules\@ccusage\ccusage-win32-x64\bin\ccusage.exe`, so that the next reading fails, and choose **Refresh**. Then use only Tab and the arrow keys. Expected: the message appears, and you can still scroll to the last line of the page.

What it does not prove: how a screen reader sounds, or real Windows high contrast. Neither was tested.
