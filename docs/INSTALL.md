# Install, update, and remove

Windows 10 or 11, 64-bit. Tested on Windows 11. No administrator rights are needed.

## Install

1. Download `Usagewell-Setup-0.1.0.exe` from the Releases page.
2. Check that the download is intact. Open PowerShell in the download folder and run:

   ```text
   Get-FileHash .\Usagewell-Setup-0.1.0.exe
   ```

   The result must equal the SHA-256 on the release page. Capital and small letters do not matter. If it does not, delete the file.
3. Run the file. The installer is not code-signed, so Windows may show "Windows protected your PC". If the checksum matched, choose **More info**, then **Run anyway**.
4. Usagewell opens when setup is done. Later, open it from the Start menu, in the folder **Local AI Usage Tracker**. Setup creates no desktop icon.

The app needs about 320 MB. It finds the records of your AI tools by itself. If a tool is missing, open **Data sources** to see which tools the app looked for.

## Command line

Open a new terminal window after setup and run `usagewell`. If another program already uses that command, setup leaves it out and changes nothing of the other program.

## Use it without installing

`Usagewell-0.1.0-win.zip` holds the same desktop app. Compare its SHA-256 first, as above, with the file name of the zip. This program is not code-signed either, so Windows may show the same warning. Extract the whole folder and run `Usagewell.exe`. It adds no Start menu entry and no `usagewell` command.

## Update

There are no automatic updates. Download the new setup file and run it; it replaces the old version and keeps your settings. If you use the zip, replace the whole folder.

## Remove

Open Windows **Settings > Apps > Installed apps**, find Usagewell, and choose **Uninstall**. On Windows 10 the page is called **Apps & features**. This also removes the `usagewell` command and the app's settings. The records of your AI tools are not touched, and files you exported stay where you saved them.

If you used the zip, delete its folder. The app's settings are in `%APPDATA%\usage-tracker-45264d39`; delete that folder too.

## Build it yourself

With Node.js 22.15 or later, on Windows, with an internet connection:

```text
npm ci
npm test
npm run pack:win
```

The files are written to `dist`. Their checksums differ from those on the release page, because each build contains its own times.
