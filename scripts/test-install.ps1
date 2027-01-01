# Installs the built setup silently, checks the app and CLI on synthetic data, uninstalls, and
# confirms nothing is left. Refuses to run if the app is already installed.
# -Foreign also creates an imaginary other product with the same name: files, settings, shortcuts, and registry entries
# in every place it could use. It confirms that all are unchanged and that its removal command was never started.
# Its command is either where ours would go (same-place) or elsewhere on PATH (on-path).
# Programs of that product, with the same file name as ours, also run the whole time.
# Every run also compares the installed programs, start entries, and shortcuts of all real products before and after.
param(
  [Parameter(Mandatory)][string]$DemoHome,
  [string]$Setup = (Get-ChildItem "$PSScriptRoot\..\dist\*-Setup-*.exe" | Sort-Object LastWriteTime | Select-Object -Last 1).FullName,
  [ValidateSet('none', 'same-place', 'on-path')][string]$Foreign = 'none'
)
$ErrorActionPreference = 'Stop'
$brand = node --input-type=module -e "import { pathToFileURL } from 'node:url'; const { BRAND } = await import(pathToFileURL(process.argv[1])); console.log(JSON.stringify(BRAND))" "$PSScriptRoot\..\src\core\brand.js" | ConvertFrom-Json
$product = $brand.name; $cli = $brand.cli; $id = $brand.id; $folder = $brand.menuFolder
$local = $env:LOCALAPPDATA; $menu = "$env:APPDATA\Microsoft\Windows\Start Menu\Programs"; $desktop = [Environment]::GetFolderPath('Desktop')
$app = "$local\Programs\$id"; $settings = "$env:APPDATA\$id"; $shim = "$local\Microsoft\WindowsApps\$cli.cmd"
$script:failed = 0
function Test-That($name, $ok) { if ($ok) { "PASS  $name" } else { "FAIL  $name"; $script:failed++ } }
function Test-OurShim { (Test-Path $shim) -and (Get-Content $shim -TotalCount 1) -like "*$id*" }
function Get-Traces {
  Get-ChildItem $local, "$local\Programs", $env:APPDATA, $menu, $desktop -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "$id*" -or $_.Name -eq $folder } | ForEach-Object FullName
  if (Test-OurShim) { $shim }
  Get-ChildItem 'HKCU:\Software', 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' -ErrorAction SilentlyContinue |
    Where-Object { "$($_.GetValue('InstallLocation')) $($_.GetValue('UninstallString'))" -like "*$id*" } | ForEach-Object Name
}
$existing = @(Get-Traces); if ($existing) { 'Already present, stopping:'; $existing; exit 2 }

$otherPath = Join-Path ([IO.Path]::GetTempPath()) "other-product-$PID"
$foreignExe = "$local\Programs\$cli\$product.exe"
$foreignFiles = @("$local\$cli-updater\installer.exe", "$env:APPDATA\$cli\settings.json", "$local\$cli\usage.db", "$local\Programs\$cli\x.txt", "$menu\$product.lnk", "$menu\$product\$product.lnk", "$desktop\$product.lnk",
  $(if ($Foreign -eq 'on-path') { "$otherPath\$cli.cmd" } else { $shim }))
# The top item of each: its folder, or the file itself where the folder is shared.
$foreignRoots = $foreignFiles | ForEach-Object { if ((Split-Path $_) -in $menu, $desktop, (Split-Path $shim)) { $_ } else { Split-Path $_ } }
$foreignKeys = "Software\$product", "Software\Microsoft\Windows\CurrentVersion\Uninstall\$product", "Software\Classes\$cli", "Software\Microsoft\Windows\CurrentVersion\App Paths\$product.exe"
$occupied = @($foreignRoots + $shim + ($foreignKeys | ForEach-Object { "HKCU:\$_" }) | Where-Object { Test-Path $_ })
if ($occupied) { 'Another product may own these, stopping:'; $occupied; exit 2 }
function Get-KeyState($path) { # Every value of one registry key, with its type.
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($path); if (-not $key) { return "MISSING HKCU\$path" }
  try { "HKCU\$path"; $key.GetValueNames() | Sort-Object | ForEach-Object { "HKCU\$path [$_] $($key.GetValueKind($_)) $($key.GetValue($_, '', 'DoNotExpandEnvironmentNames') -join ' ')" } } finally { $key.Dispose() }
}
function Get-ForeignState {
  $foreignFiles + $foreignExe | ForEach-Object { if (Test-Path $_) { "$((Get-FileHash $_).Hash) $((Get-Item $_).LastWriteTimeUtc.Ticks) $_" } else { "MISSING $_" } }
  $foreignKeys | ForEach-Object { Get-KeyState $_ }
}
function Get-ForeignContents { $foreignRoots | Where-Object { Test-Path $_ -PathType Container } | ForEach-Object { Get-ChildItem $_ -Force -Recurse | ForEach-Object FullName } }
# What all real products have in the places that setup writes to. Only names, except for the list of installed programs.
function Get-Neighbors {
  $windows = 'Software\Microsoft\Windows\CurrentVersion'
  Get-ChildItem "HKCU:\$windows\Uninstall" -ErrorAction SilentlyContinue | ForEach-Object { Get-KeyState "$windows\Uninstall\$($_.PSChildName)" }
  foreach ($k in "$windows\Run", "$windows\RunOnce") { Get-KeyState $k }
  foreach ($k in 'Software', 'Software\Classes', "$windows\App Paths") { Get-ChildItem "HKCU:\$k" -ErrorAction SilentlyContinue | ForEach-Object Name }
  Get-ChildItem $menu -Force -Recurse | ForEach-Object { "$($_.FullName) $(if (-not $_.PSIsContainer) { $_.LastWriteTimeUtc.Ticks })" }
  Get-ChildItem $desktop, "$local\Programs", "$local\Microsoft\WindowsApps", $env:APPDATA -Force | ForEach-Object FullName
}
$createdKeys = [Collections.Generic.List[string]]::new()
function Add-ForeignKey($path, $values) { # Notes each level it creates, so that exactly those can be removed.
  $parts = $path -split '\\'
  for ($i = 1; $i -le $parts.Count; $i++) {
    $level = $parts[0..($i - 1)] -join '\'
    if (-not (Test-Path "HKCU:\$level")) { [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($level).Dispose(); $createdKeys.Add($level) }
  }
  foreach ($v in $values.GetEnumerator()) { [Microsoft.Win32.Registry]::SetValue("HKEY_CURRENT_USER\$path", $v.Key, $v.Value) }
}

function Get-UserPath { $key = Get-Item 'HKCU:\Environment'; "$($key.GetValueKind('Path')) $($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames'))" }
function Start-Sleeper($exe) { # A single process, unlike the desktop app.
  $env:ELECTRON_RUN_AS_NODE = '1'
  try { Start-Process $exe '-e', 'setTimeout(()=>{},300000)' -PassThru -WindowStyle Hidden } finally { Remove-Item Env:ELECTRON_RUN_AS_NODE }
}
# All of these were absent before this run, so only files and keys made here are removed. A key with others in it stays.
function Remove-ForeignProduct {
  $foreignProcesses | Where-Object { $_ -and -not $_.HasExited } | ForEach-Object { $_.Kill(); $_.WaitForExit() }
  # Registry entries first: a file that is still held must not keep them here.
  for ($i = $createdKeys.Count - 1; $i -ge 0; $i--) {
    try { [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey($createdKeys[$i], $false) } catch { "Left in place: HKCU\$($createdKeys[$i]) ($($_.Exception.Message))" }
  }
  $createdKeys.Clear()
  foreach ($f in $foreignRoots | Where-Object { Test-Path $_ }) { try { Remove-Item $f -Recurse -Force } catch { "Left in place: $f ($($_.Exception.Message))" } }
}
function Invoke-Cleanup($step) { try { & $step } catch { "FAIL  cleanup: $($_.Exception.Message)"; $script:failed++ } } # The next step still runs.
$foreignProcesses = @()
$pathBefore = Get-UserPath; $envBefore = $env:Path, $env:USAGEWELL_DATA_HOME
$work = Join-Path ([IO.Path]::GetTempPath()) "install-test-$PID"; $sleepers = @()
try {
  $env:USAGEWELL_DATA_HOME = $DemoHome
  $null = New-Item -ItemType Directory $work
  $neighborsBefore = @(Get-Neighbors)
  if ($Foreign -ne 'none') {
    foreach ($f in $foreignFiles) { $null = New-Item -ItemType Directory -Force (Split-Path $f); [IO.File]::WriteAllText($f, "@echo other product $(New-Guid)`r`n") }
    if ($Foreign -eq 'on-path') { $env:Path += ";$otherPath" }
    $removal = "cmd.exe /d /c echo started> `"$work\other-removal.txt`""
    Add-ForeignKey $foreignKeys[0] @{ InstallLocation = "$local\Programs\$cli"; License = "$(New-Guid)" }
    Add-ForeignKey $foreignKeys[1] @{ DisplayName = "$product 1.0"; Publisher = 'Other product'; InstallLocation = "$local\Programs\$cli"; UninstallString = $removal; QuietUninstallString = $removal }
    Add-ForeignKey $foreignKeys[2] @{ '' = 'URL:other product'; 'URL Protocol' = '' }
    Add-ForeignKey $foreignKeys[3] @{ '' = $foreignExe }
    Copy-Item (Get-Command node).Source $foreignExe; Copy-Item $foreignExe "$work\$product.exe"
    $foreignBefore = @(Get-ForeignState); 'Before:'; $foreignBefore; $contentsBefore = @(Get-ForeignContents)
    # Two from each folder, because electron-builder's search misses a single one. The second folder is where the
    # copied uninstaller is started from.
    $foreignProcesses = $foreignExe, $foreignExe, "$work\$product.exe", "$work\$product.exe" | ForEach-Object { Start-Sleeper $_ }
    $sleepers += $foreignProcesses
  } else {
    $null = New-Item -ItemType Directory "$work\chosen"; Set-Content "$work\chosen\keep.txt" 'keep'
    $p = Start-Process $Setup "/S /D=$work\chosen" -Wait -PassThru
    Test-That 'setup refuses a folder given with /D and leaves it alone' ($p.ExitCode -eq 2 -and @(Get-ChildItem $work -Recurse).Count -eq 2 -and -not (Get-Traces))
  }
  $p = Start-Process $Setup '/S' -Wait -PassThru
  Test-That 'setup reports success' ($p.ExitCode -eq 0)
  Test-That 'app installed' (Test-Path "$app\$product.exe")
  Test-That 'license files installed' ((Test-Path "$app\resources\THIRD_PARTY_NOTICES.md") -and (Test-Path "$app\LICENSES.chromium.html") -and (Test-Path "$app\LICENSE.electron.txt"))
  Test-That 'Start menu shortcut' (Test-Path "$menu\$folder\$product.lnk")
  if ($Foreign -eq 'none') {
    Test-That 'CLI launcher installed' (Test-OurShim)
    $cmdOut = cmd /c "$cli tools --range all 2>nul" | Out-String; Test-That 'cmd: found on PATH' ($cmdOut -match 'Claude Code')
    $command = $shim
  } else {
    Test-That 'CLI launcher left out' (-not (Test-OurShim))
    $cmdOut = cmd /c $cli | Out-String; Test-That "cmd: '$cli' still starts the other product" ($cmdOut -match '^other product')
    $command = "$app\resources\$cli.cmd"
  }
  $version = & $command --version; Test-That "PowerShell: --version ($version)" ($LASTEXITCODE -eq 0 -and $version -match '\d+\.\d+\.\d+')
  $json = & $command summary --range all --json 2>$null | Out-String | ConvertFrom-Json; Test-That "PowerShell: usage read ($($json.totals.total) tokens)" ($json.totals.total -gt 0)
  & $command nonsense 2>$null; Test-That 'usage error exit code is 2' ($LASTEXITCODE -eq 2)
  $p = Start-Process "$app\$product.exe" -PassThru; Start-Sleep 6
  $p.Refresh(); Test-That "desktop window opens ('$($p.MainWindowTitle)')" (-not $p.HasExited -and $p.MainWindowHandle -ne 0)
  $null = $p.CloseMainWindow(); Test-That 'desktop closes cleanly' ($p.WaitForExit(8000)); if (-not $p.HasExited) { $p.Kill($true) }
  Test-That 'app data is in our own folder' (Test-Path $settings)
  $uninstaller = (Get-ChildItem $app -Filter 'Uninstall*.exe' | Select-Object -First 1).FullName
  Copy-Item $uninstaller "$work\second-removal.exe"
  if ($Foreign -eq 'none') {
    $sleepers += $busy = Start-Sleeper "$app\$product.exe"; Start-Sleep 1
    $p = Start-Process $Setup '/S' -Wait -PassThru
    Test-That 'setup changes nothing while our program file is in use' ($p.ExitCode -eq 2 -and -not $busy.HasExited -and (Test-Path "$app\resources\app.asar") -and (Test-OurShim))
    $busy.Kill(); $busy.WaitForExit()
  }
  Set-Content "$settings\kept-by-upgrade.txt" 'x'
  $p = Start-Process "$app\$product.exe" -PassThru; Start-Sleep 4
  $wasOpen = -not $p.HasExited
  $again = Start-Process $Setup '/S' -Wait -PassThru
  Test-That 'installing again over the open app works' ($wasOpen -and $again.ExitCode -eq 0 -and $p.HasExited -and (Test-Path "$app\$product.exe") -and (Test-Path "$menu\$folder\$product.lnk") -and ((Test-OurShim) -eq ($Foreign -eq 'none')))
  Test-That 'installing again keeps the settings' (Test-Path "$settings\kept-by-upgrade.txt")
  $p = Start-Process "$app\$product.exe" -PassThru; Start-Sleep 4 # Removal must also cope with an open app.
  $wasOpen = -not $p.HasExited
  if ($Foreign -eq 'none') { # With another product, its program beside the copy stops the copy earlier.
    function Test-Intact { -not $p.HasExited -and (Test-Path "$app\resources\app.asar") -and (Test-Path "$menu\$folder\$product.lnk") -and (Test-OurShim) -and @(Get-Traces) -like 'HKEY_*\Uninstall\*' }
    # The first hands over to a temporary copy, so its exit code is always 0. With _?= it does the work itself.
    Start-Process "$work\second-removal.exe" '/S' -Wait
    Test-That 'a copied uninstaller removes nothing while our app is open' (Test-Intact)
    $copied = Start-Process "$work\second-removal.exe" "/S _?=$work" -Wait -PassThru
    Test-That "it reports that it stopped (exit code $($copied.ExitCode))" ($copied.ExitCode -eq 2 -and (Test-Intact))
  }
  Start-Process $uninstaller '/S' -Wait
  for ($i = 0; $i -lt 40 -and (Get-Traces); $i++) { Start-Sleep -Milliseconds 500 }
  $left = @(Get-Traces); Test-That "nothing left after removal with the app open $($left -join '; ')" ($wasOpen -and -not $left)
  # Someone can confirm removal twice. The second one finds no registry entries.
  $second = Start-Process "$work\second-removal.exe" "/S _?=$app" -Wait -PassThru
  Test-That 'a second removal leaves nothing behind' ($second.ExitCode -eq 0 -and -not (Get-Traces))
  # A copy started from another folder must not close programs or delete files there.
  # Its exit code says nothing, because it hands over to a temporary copy of itself.
  Start-Process "$work\second-removal.exe" '/S' -Wait
  Test-That 'a copied uninstaller leaves its folder alone' (Test-Path "$work\second-removal.exe")
  if ($Foreign -ne 'none') {
    Test-That 'the running programs of the other product were not closed' (-not ($foreignProcesses | Where-Object HasExited))
    $foreignAfter = @(Get-ForeignState); 'After:'; $foreignAfter
    $missing = @($foreignBefore -like 'MISSING *'); $changed = @(Compare-Object $foreignBefore $foreignAfter | ForEach-Object InputObject)
    Test-That "all $($foreignFiles.Count + 1) files and $($foreignKeys.Count) registry entries of the other product unchanged $($changed -join '; ')" (-not $missing -and -not $changed)
    Test-That 'nothing added to its folders' (-not (Compare-Object $contentsBefore @(Get-ForeignContents)))
    Test-That 'its removal command was never started' (-not (Test-Path "$work\other-removal.txt"))
    # The comparisons must be able to fail. This changes only our own invented product, which is removed next.
    [Microsoft.Win32.Registry]::SetValue("HKEY_CURRENT_USER\$($foreignKeys[1])", 'Publisher', 'changed'); [IO.File]::AppendAllText($foreignFiles[1], ' ')
    Test-That 'control: one changed file and one changed registry value are noticed' (@(Compare-Object $foreignAfter @(Get-ForeignState) | Where-Object SideIndicator -eq '=>').Count -eq 2)
    Remove-ForeignProduct
  } else {
    $shared = @($foreignRoots | Where-Object { Test-Path $_ }); Test-That "nothing written under the shared name $($shared -join '; ')" (-not $shared)
  }
  Test-That 'user PATH unchanged' ($pathBefore -ceq (Get-UserPath))
  # Another program that updates itself during the test would also show here.
  $changed = @(Compare-Object $neighborsBefore @(Get-Neighbors) | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" })
  Test-That "installed programs, start entries, and shortcuts of all other products unchanged ($($neighborsBefore.Count) compared) $($changed -join '; ')" ($neighborsBefore.Count -gt 0 -and -not $changed)
} finally {
  Invoke-Cleanup { $sleepers | Where-Object { -not $_.HasExited } | ForEach-Object { $_.Kill(); $_.WaitForExit() } }
  # Only still there if a step above stopped the script.
  Invoke-Cleanup { Get-ChildItem $app -Filter 'Uninstall*.exe' -ErrorAction SilentlyContinue | ForEach-Object { Start-Process $_.FullName '/S' -Wait } }
  if ($Foreign -ne 'none') { Invoke-Cleanup { Remove-ForeignProduct } }
  Invoke-Cleanup { if (Test-Path $work) { Remove-Item $work -Recurse -Force } }
  $env:Path, $env:USAGEWELL_DATA_HOME = $envBefore
}
exit $script:failed
