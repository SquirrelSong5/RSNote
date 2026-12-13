Unicode true
RequestExecutionLevel user
!include "LogicLib.nsh"
!include "WinMessages.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RSNote"
Name "RSNote"
OutFile "${OUT}"
InstallDir "D:\Program Files\RSNote"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
Icon "${SRC}\resources\RSNote.ico"
UninstallIcon "${SRC}\resources\RSNote.ico"
SetCompressor zlib
ShowInstDetails show
Function .onInit
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $0 == ""
  ${AndIf} $INSTDIR == "D:\Program Files\RSNote"
  ${AndIfNot} ${FileExists} "D:\*.*"
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\RSNote"
  ${EndIf}
FunctionEnd
Page directory
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
LoadLanguageFile "${NSISDIR}\Contrib\Language files\SimpChinese.nlf"

!macro UserPath action
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "path.ps1"
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\path.ps1" -Action ${action} -Bin "$INSTDIR\bin"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "无法更新当前用户 PATH，请检查目录和权限。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=3000
!macroend

Section
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $0 != ""
  ${AndIf} $0 != $INSTDIR
    MessageBox MB_ICONSTOP "请先卸载原位置的 RSNote，或选择 $0 更新。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  IfFileExists "$INSTDIR\RSNote.exe" existing
  IfFileExists "$INSTDIR\*.*" 0 ready
    MessageBox MB_ICONSTOP "请选择空目录或已有 RSNote 的安装目录。" /SD IDOK
    SetErrorLevel 1
    Abort
  existing:
    IfFileExists "$INSTDIR\resources\app\native\main.js" ready
    SetErrorLevel 1
    Abort
  ready:
  SetOutPath "$INSTDIR"
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\RSNote.lnk" "$INSTDIR\RSNote.exe" "" "$INSTDIR\resources\RSNote-${VERSION}.ico" 0
  WriteRegStr HKCU "${KEY}" "DisplayName" "RSNote"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\RSNote.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  !insertmacro UserPath add
SectionEnd

Section "Uninstall"
  !insertmacro UserPath remove
  Delete "$SMPROGRAMS\RSNote.lnk"
  !include "${FILES}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
  DeleteRegKey /ifempty HKCU "Software\RSNote"
SectionEnd
