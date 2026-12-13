Unicode true
RequestExecutionLevel user
SetCompressor zlib
ShowInstDetails hide
InstProgressFlags smooth
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "WinMessages.nsh"
!include "FileFunc.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\RSNote"
Name "RSNote"
OutFile "${OUT}"
InstallDir "D:\Program Files\RSNote"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
!define MUI_ICON "${SRC}\resources\RSNote.ico"
!define MUI_UNICON "${SRC}\resources\RSNote.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "${ART}\welcome.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "${ART}\header.bmp"
!define MUI_WELCOMEPAGE_TITLE "欢迎安装 RSNote ${VERSION}"
!define MUI_WELCOMEPAGE_TEXT "创作自己的 Minecraft 红石音乐。$\r$\n$\r$\n安装向导将添加桌面编辑器和 rsnote 命令。你可以选择安装位置和桌面快捷方式。$\r$\n$\r$\n升级前请先退出 RSNote。原有工程、草稿和音色缓存都会保留。"
!define MUI_FINISHPAGE_RUN "$INSTDIR\RSNote.exe"
!define MUI_FINISHPAGE_RUN_TEXT "打开 RSNote"
!define MUI_FINISHPAGE_TEXT "从开始菜单打开 RSNote，试听《山谷来信》，或新建自己的工程。$\r$\n$\r$\n在新终端运行 rsnote doctor 检查命令行。"
!define MUI_ABORTWARNING
Var DesktopLink
Var UpdatePid
Var StatusFile
Var DesktopOption
BrandingText "RSNote  ${VERSION}"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_COMPONENTS
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"

Function .onInit
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${ART}\Wizard.exe"
  StrCpy $DesktopLink "no"
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${GetParameters} $1
  ${GetOptions} $1 "/DESKTOP=" $DesktopOption
  ${GetOptions} $1 "/STATUS=" $StatusFile
  ${If} $StatusFile != ""
    IntFmt $StatusFile "%u" $StatusFile
    StrCpy $StatusFile "$TEMP\rsnote-setup-$StatusFile.status"
  ${EndIf}
  ${GetOptions} $1 "/UPDATE=" $UpdatePid
  ${If} $UpdatePid != ""
    ${If} $0 == ""
    ${OrIf} $0 != $INSTDIR
      SetErrorLevel 1
      Abort
    ${EndIf}
    ; Wait for draft flush and process exit before replacing any application files.
    System::Call 'kernel32::OpenProcess(i 0x100000, i 0, i $UpdatePid) p.r2'
    ${If} $2 != 0
      System::Call 'kernel32::WaitForSingleObject(p r2, i 60000) i.r3'
      System::Call 'kernel32::CloseHandle(p r2)'
      ${If} $3 != 0
        SetErrorLevel 1
        Abort
      ${EndIf}
    ${EndIf}
  ${EndIf}
  ${If} $0 == ""
  ${AndIf} $INSTDIR == "D:\Program Files\RSNote"
  ${AndIfNot} ${FileExists} "D:\*.*"
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\RSNote"
  ${EndIf}
  ${IfNot} ${Silent}
    ${If} $DesktopOption == ""
    ${AndIf} $UpdatePid != ""
    ${AndIfNot} ${FileExists} "$DESKTOP\RSNote.lnk"
      StrCpy $DesktopOption "no"
    ${EndIf}
    ClearErrors
    ExecWait '"$PLUGINSDIR\Wizard.exe" "$EXEPATH" "$INSTDIR" "${VERSION}" "/DESKTOP=$DesktopOption" "/UPDATE=$UpdatePid"' $0
    IfErrors 0 +3
      SetErrorLevel 1
      Quit
    SetErrorLevel $0
    Quit
  ${EndIf}
FunctionEnd


!macro UserPath action
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "path.ps1"
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\path.ps1" -Action ${action} -Bin "$INSTDIR\bin" -DesktopLink "$DesktopLink" -Version "${VERSION}"'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "无法更新当前用户 PATH，请检查目录和权限。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=3000
!macroend

!macro Phase number title caption
  ${If} $StatusFile != ""
    FileOpen $9 "$StatusFile" w
    FileWrite $9 "${number}"
    FileClose $9
  ${EndIf}
  ${IfNot} ${Silent}
    !insertmacro MUI_HEADER_TEXT "正在安装 RSNote    ${number} / 3" "${title}"
  ${EndIf}
  SetDetailsPrint both
  DetailPrint "${caption}"
  SetDetailsPrint listonly
!macroend

Section "RSNote 编辑器与命令行" Core
  SectionIn RO
  ClearErrors
  ExecWait '"$PLUGINSDIR\Wizard.exe" --check "$INSTDIR"' $0
  IfErrors 0 +3
    SetErrorLevel 33
    Abort
  ${If} $0 != 0
    SetErrorLevel 32
    Abort
  ${EndIf}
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
  !insertmacro Phase 1 "准备桌面编辑器" "正在展开应用和运行环境…"
  SetOutPath "$INSTDIR"
  File /r /x resources /x bin "${SRC}\*.*"
  !insertmacro Phase 2 "装入创作工具" "正在写入音色库、原创示例和独立命令行…"
  SetOutPath "$INSTDIR\resources"
  File /r "${SRC}\resources\*.*"
  SetOutPath "$INSTDIR\bin"
  File /r "${SRC}\bin\*.*"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "创建桌面快捷方式" Desktop
  ${If} $DesktopOption == "no"
    StrCpy $DesktopLink "no"
  ${Else}
  ${If} $UpdatePid == ""
  ${OrIf} $DesktopOption == "yes"
  ${OrIf} ${FileExists} "$DESKTOP\RSNote.lnk"
    StrCpy $DesktopLink "yes"
  ${EndIf}
  ${EndIf}
SectionEnd

Section -Register
  !insertmacro Phase 3 "连接桌面和终端" "正在配置快捷方式和 rsnote 命令…"
  ; Shell registration has no measurable byte progress. Use the native
  ; animated marquee only while waiting for the shell to pick up changes.
  ${IfNot} ${Silent}
    System::Call 'user32::GetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -16) i.r1'
    IntOp $2 $1 | 0x08
    System::Call 'user32::SetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -16, i r2)'
    SendMessage $mui.InstFilesPage.ProgressBar 0x40A 1 32
  ${EndIf}
  WriteRegStr HKCU "${KEY}" "DisplayName" "RSNote"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\RSNote.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  !insertmacro UserPath add
  ${IfNot} ${Silent}
    SendMessage $mui.InstFilesPage.ProgressBar 0x40A 0 0
    System::Call 'user32::SetWindowLongW(p $mui.InstFilesPage.ProgressBar, i -16, i r1)'
  ${EndIf}
  SetDetailsPrint both
  DetailPrint "安装完成"
  ${If} $UpdatePid != ""
    SetOutPath "$INSTDIR"
    Exec '"$INSTDIR\RSNote.exe"'
  ${EndIf}
SectionEnd

!insertmacro MUI_FUNCTION_DESCRIPTION_BEGIN
  !insertmacro MUI_DESCRIPTION_TEXT ${Core} "安装编辑器、开始菜单入口和独立的 rsnote 命令。命令行会自动加入当前用户 PATH。"
  !insertmacro MUI_DESCRIPTION_TEXT ${Desktop} "在当前用户的桌面上放置 RSNote 图标，双击即可打开。"
!insertmacro MUI_FUNCTION_DESCRIPTION_END

Section "Uninstall"
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File "${ART}\Wizard.exe"
  ClearErrors
  ExecWait '"$PLUGINSDIR\Wizard.exe" --check "$INSTDIR"' $0
  IfErrors 0 +3
    SetErrorLevel 33
    Abort
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "请保存并退出 RSNote 后再卸载。" /SD IDOK
    SetErrorLevel 32
    Abort
  ${EndIf}
  StrCpy $DesktopLink "no"
  !insertmacro UserPath remove
  !include "${FILES}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
  DeleteRegKey /ifempty HKCU "Software\RSNote"
SectionEnd
