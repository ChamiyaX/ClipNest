; ClipNest only ever deletes its own files. electron-builder's default removes the whole install folder,
; which would destroy anything else kept there. The folder itself goes only when it is empty.
!include "remove-files.nsh"

!macro customRemoveFiles
  SetOutPath $TEMP
  ; The program goes first: if it is locked, stop before touching anything else.
  Delete "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    Abort "ClipNest is still in use. Close it and try again."
  ${endif}
  !insertmacro removeAppFiles "$INSTDIR"
  RMDir "$INSTDIR"
!macroend

!ifndef BUILD_UNINSTALLER
  !include "getProcessInfo.nsh"
  Var pid
  Var oldDir
  Var oldSafe

  ; Version 1.0.0 shipped the default uninstaller. Never run it: remove its files here instead.
  !macro retireUnsafeVersion ROOT
    ReadRegStr $oldSafe ${ROOT} "${INSTALL_REGISTRY_KEY}" SafeUninstall
    ${if} $oldSafe == ""
      ReadRegStr $oldDir ${ROOT} "${INSTALL_REGISTRY_KEY}" PreviousLocation
      ${if} $oldDir == ""
        ReadRegStr $oldDir ${ROOT} "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${endif}
      ${if} $oldDir != ""
        Delete "$oldDir\${APP_EXECUTABLE_FILENAME}"
        ${if} ${FileExists} "$oldDir\${APP_EXECUTABLE_FILENAME}"
          MessageBox MB_OK|MB_ICONEXCLAMATION "ClipNest is still open. Close it, then run this installer again." /SD IDOK
          SetErrorLevel 2
          Quit
        ${endif}
        !insertmacro removeAppFiles "$oldDir"
        RMDir "$oldDir"
        DeleteRegValue ${ROOT} "${UNINSTALL_REGISTRY_KEY}" UninstallString
        DeleteRegValue ${ROOT} "${INSTALL_REGISTRY_KEY}" PreviousLocation
      ${endif}
    ${endif}
  !macroend

  !macro customCheckAppRunning
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
    !insertmacro retireUnsafeVersion SHELL_CONTEXT
    ${if} $installMode == "all"
      !insertmacro retireUnsafeVersion HKCU
    ${endif}
  !macroend

  ; When 1.0.0 was installed into a folder that holds a project, suggest the normal folder this time.
  !macro customInit
    ReadRegStr $oldSafe HKCU "${INSTALL_REGISTRY_KEY}" SafeUninstall
    ReadRegStr $oldDir HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${if} $oldSafe == ""
    ${andIf} $oldDir != ""
    ${andIf} ${FileExists} "$oldDir\package.json"
      WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" PreviousLocation "$oldDir"
      WriteRegStr HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation "$LocalAppData\Programs\${APP_FILENAME}"
      ${if} $INSTDIR == $oldDir
        StrCpy $INSTDIR "$LocalAppData\Programs\${APP_FILENAME}"
      ${endif}
    ${endif}
  !macroend

  !macro customInstall
    WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" SafeUninstall "1"
  !macroend
!else
  !include "getProcessInfo.nsh"
  Var pid
  !macro customCheckAppRunning
    !insertmacro IS_POWERSHELL_AVAILABLE
    !insertmacro _CHECK_APP_RUNNING
  !macroend
!endif
