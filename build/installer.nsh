; Additions to electron-builder's setup and removal. APP_PACKAGE_NAME is BRAND.id, which no other product uses.

; The command name comes from brand.js. The build stops if it is not found there.
!searchparse /file "${PROJECT_DIR}\src\core\brand.js" "cli: '" CLI_NAME "'"
; Windows already has this per-user folder on PATH. The user's PATH variable is never edited.
!define CLI_DIR "$LOCALAPPDATA\Microsoft\WindowsApps"
!define CLI_SHIM "${CLI_DIR}\${CLI_NAME}.cmd"
!define CLI_MARK "@rem ${APP_PACKAGE_NAME} command-line launcher"

; Removal would also delete the settings folder named after the display name, which may be another product's.
!ifdef APP_PRODUCT_FILENAME
  !undef APP_PRODUCT_FILENAME
!endif

; Setup would treat every file and running program in a folder given with /D= as its own, and removal would delete
; them all. The command-line launcher also expects the standard folder. So that switch is refused.
!macro refuseCustomFolder
  !insertmacro GetDParameter $R0
  ${If} $R0 != ""
    MessageBox MB_OK|MB_ICONSTOP "${PRODUCT_NAME} can only be installed in its standard folder. Run setup without /D." /SD IDOK
    SetErrorLevel 2
    Quit
  ${EndIf}
!macroend
!macro customInit
  !insertmacro refuseCustomFolder
!macroend

; Stops unless our program file can be opened for writing.
!macro requireFree
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    checkInUse:
    StrCpy $R2 0
    ${Do}
      ClearErrors
      FileOpen $R1 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a ; fails while it runs, and writes nothing
      ${IfNot} ${Errors}
        FileClose $R1
        ${ExitDo}
      ${EndIf}
      IntOp $R2 $R2 + 1
      ${If} $R2 > 10 ; about 3 seconds, for a program that is closing or a virus scan
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY checkInUse
        SetErrorLevel 2
        Quit
      ${EndIf}
      Sleep 300
    ${Loop}
  ${EndIf}
!macroend

!macro customUnInit
  !insertmacro refuseCustomFolder
  ; For a copied uninstaller, $INSTDIR is our real folder only from here on. By now removal is always silent,
  ; so show messages again for this check, unless the user asked for silence with /S.
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/S" $R1
  ${If} ${Errors}
    SetSilent normal
  ${EndIf}
  !insertmacro requireFree
  SetSilent silent
!macroend

; electron-builder closes programs running from our install folder. When PowerShell is blocked it would instead close
; them by file name alone, which could be another product, so that step is skipped then. It also misses a single
; process, and folders with an apostrophe. So always confirm that our program file is free before changing anything.
!include "getProcessInfo.nsh"
Var pid
!macro customCheckAppRunning
  ; Started from PowerShell 7, setup inherits a module path that breaks the Windows PowerShell used here.
  System::Call 'kernel32::SetEnvironmentVariable(t "PSModulePath", p 0)'
  !insertmacro IS_POWERSHELL_AVAILABLE
  ; A copy of the uninstaller started elsewhere has that folder as $INSTDIR here. Programs there are not ours.
  StrLen $R3 "\${APP_PACKAGE_NAME}"
  StrCpy $R3 $INSTDIR "" -$R3
  ${If} $IsPowerShellAvailable == 0
  ${AndIf} $R3 == "\${APP_PACKAGE_NAME}"
    !insertmacro _CHECK_APP_RUNNING
  ${EndIf}
  !insertmacro requireFree
!macroend

; Deletes the launcher if it is ours. Then sets $R0 to 1 when that name is free, or 0 when another program owns it.
!macro removeShim
  StrCpy $R0 1
  ${If} ${FileExists} "${CLI_SHIM}"
    StrCpy $R0 0
    ClearErrors
    FileOpen $R1 "${CLI_SHIM}" r
    ${IfNot} ${Errors}
      FileRead $R1 $R2
      FileClose $R1
      StrLen $R3 "${CLI_MARK}"
      StrCpy $R2 $R2 $R3
      ${If} $R2 == "${CLI_MARK}"
        Delete "${CLI_SHIM}"
        StrCpy $R0 1
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; electron-builder keeps a copy of the setup file for auto-update, which this app does not have.
!macro removeSetupCopy
  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  RMDir "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
!macroend

!macro customInstall
  !insertmacro removeShim
  ${If} $R0 == 1
    ; Leave the command out if PATH already has one with this name, because ours could hide it. 1 means not found.
    nsExec::Exec `"$SYSDIR\where.exe" /Q $$PATH:${CLI_NAME}`
    Pop $R1
    ${If} $R1 == 1
      CreateDirectory "${CLI_DIR}"
      CopyFiles /SILENT "$INSTDIR\resources\${CLI_NAME}.cmd" "${CLI_SHIM}"
    ${EndIf}
  ${EndIf}
  !insertmacro removeSetupCopy
!macroend

!macro customUnInstall
  ; Without our registry key, electron-builder would delete a shortcut outside our Start menu folder.
  StrCpy $oldStartMenuLink "$SMPROGRAMS\${MENU_FILENAME}\${SHORTCUT_NAME}.lnk"
  !insertmacro removeShim
  !insertmacro removeSetupCopy
!macroend
