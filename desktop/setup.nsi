Unicode true
RequestExecutionLevel user
ManifestDPIAware true
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!define APP "Atlas Dashboard"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\AtlasDashboard"
!define BASE "$LOCALAPPDATA\Programs\Atlas Dashboard"
Name "${APP}"
OutFile "${OUTPUT}"
InstallDir "${BASE}"
BrandingText "Atlas Dashboard   /   ${VERSION}"
SetCompressor /SOLID zlib
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${NUMBER}"
VIAddVersionKey "ProductName" "${APP}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Atlas Dashboard Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Atlas Dashboard contributors"

!define MUI_ICON "atlas.ico"
!define MUI_UNICON "atlas.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "welcome.bmp"
!define MUI_BGCOLOR "03121E"
!define MUI_TEXTCOLOR "C5E7F5"
!define MUI_WELCOMEPAGE_TITLE "Welcome to Atlas"
!define MUI_WELCOMEPAGE_TEXT "Your projects, tasks and focus time in one dashboard.$\r$\n$\r$\nAtlas will install for your Windows account and add a shortcut to your Start menu.$\r$\n$\r$\nChoose a local workspace, host your own or connect to Atlas Host when you open the app."
!define MUI_PAGE_CUSTOMFUNCTION_SHOW StyleWelcome
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_SHOW StyleProgress
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Atlas is ready"
!define MUI_FINISHPAGE_TEXT "Open your dashboard to get started. You can always find Atlas in the Start menu."
!define MUI_FINISHPAGE_RUN "$INSTDIR\app\Atlas Dashboard.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Atlas Dashboard"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Add a desktop shortcut"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION Shortcut
!define MUI_PAGE_CUSTOMFUNCTION_SHOW StyleFinish
; Windows visual styles override the label colors on these two checkboxes.
; Scope the MUI workaround to Finish so the native checkboxes keep keyboard focus.
!define MUI_FORCECLASSICCONTROLS
!insertmacro MUI_PAGE_FINISH
!undef MUI_FORCECLASSICCONTROLS
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function StyleWelcome
  SetCtlColors $HWNDPARENT "C5E7F5" "03121E"
  ShowWindow $mui.Line.FullWindow ${SW_HIDE}
  SetCtlColors $mui.WelcomePage.Title "77EAFF" "03121E"
  CreateFont $0 "Segoe UI" 14 600
  SendMessage $mui.WelcomePage.Title ${WM_SETFONT} $0 0
  CreateFont $1 "Segoe UI" 10 400
  SendMessage $mui.WelcomePage.Text ${WM_SETFONT} $1 0
FunctionEnd

Function StyleProgress
  SetCtlColors $mui.InstFilesPage "C5E7F5" "03121E"
  SetCtlColors $mui.InstFilesPage.Text "87CDDC" "03121E"
  SetCtlColors $mui.Branding.Background "79A3B4" "03121E"
  SetCtlColors $mui.Branding.Text "79A3B4" "03121E"
  ShowWindow $mui.Line.Standard ${SW_HIDE}
  ; Center the wordmark below the real progress indicator at the current DPI.
  File /oname=$PLUGINSDIR\atlas.bmp "atlas.bmp"
  System::Alloc 16
  Pop $0
  System::Call 'user32::GetClientRect(p $mui.InstFilesPage, p r0)'
  System::Call '*$0(i,i,i.r1,i.r2)'
  System::Free $0
  IntOp $5 $1 / 3
  IntOp $6 $5 * 60
  IntOp $6 $6 / 390
  IntOp $7 $2 / 2
  System::Call 'user32::LoadImageW(p0,w "$PLUGINSDIR\atlas.bmp",i0,i r5,i r6,i 0x10) p.r8'
  System::Call 'user32::CreateWindowExW(i0,w "STATIC",w "",i 0x5000000E,i r5,i r7,i r5,i r6,p $mui.InstFilesPage,p0,p0,p0) p.r9'
  SendMessage $9 ${STM_SETIMAGE} 0 $8
FunctionEnd

Function StyleFinish
  ShowWindow $mui.Line.FullWindow ${SW_HIDE}
  SetCtlColors $mui.FinishPage.Title "77EAFF" "03121E"
  CreateFont $0 "Segoe UI" 14 600
  SendMessage $mui.FinishPage.Title ${WM_SETFONT} $0 0
  CreateFont $1 "Segoe UI" 10 400
  SendMessage $mui.FinishPage.Text ${WM_SETFONT} $1 0
  CreateFont $2 "Segoe UI" 9 400
  SendMessage $mui.FinishPage.Run ${WM_SETFONT} $2 0
  SendMessage $mui.FinishPage.ShowReadme ${WM_SETFONT} $2 0
FunctionEnd

Function Shortcut
  IfFileExists "$DESKTOP\Atlas Dashboard.lnk" +3
  WriteRegDWORD HKCU "${KEY}" "Shortcut" 1
  CreateShortCut "$DESKTOP\Atlas Dashboard.lnk" "$INSTDIR\app\Atlas Dashboard.exe"
FunctionEnd

Function .onInit
  StrCpy $INSTDIR "${BASE}"
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP "Atlas needs 64-bit Windows 10 or later." /SD IDOK
    Abort
  ${EndIf}
  SetRegView 64
  System::Call 'kernel32::CreateMutexW(p0,i0,w "Local\AtlasDashboardInstaller") p.r0 ?e'
  Pop $1
  ${If} $1 != 0
    MessageBox MB_ICONSTOP "Another Atlas installer is open." /SD IDOK
    Abort
  ${EndIf}
FunctionEnd

Section "Atlas Dashboard"
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  ; Stage on the same volume so existing files stay in place until extraction succeeds.
  ClearErrors
  GetTempFileName $2 "$INSTDIR"
  IfErrors failed
  Delete "$2"
  SetOutPath "$2"
  IfErrors failed
  SetDetailsPrint textonly
  DetailPrint "Preparing your desktop app…"
  SetDetailsPrint none
  File /r "payload\*"
  SetDetailsPrint textonly
  DetailPrint "Adding Atlas to your Start menu…"
  SetOutPath "$INSTDIR"
  ClearErrors
  GetTempFileName $3 "$INSTDIR"
  IfErrors locked
  Delete "$3"
  ClearErrors
  IfFileExists "$INSTDIR\app\*.*" 0 activate
  Rename "$INSTDIR\app" "$3"
  IfErrors locked
  activate:
  Rename "$2" "$INSTDIR\app"
  IfErrors rollback
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\Atlas Dashboard.lnk" "$INSTDIR\app\Atlas Dashboard.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "Atlas Dashboard contributors"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\app\Atlas Dashboard.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ; Clean only known app files in the prior installation.
  StrCpy $4 "$3"
  !include "clean.nsh"
  Goto done
  rollback:
  Rename "$3" "$INSTDIR\app"
  locked:
  StrCpy $4 "$2"
  !include "clean.nsh"
  failed:
  MessageBox MB_ICONSTOP "Close Atlas and check your free disk space, then run setup again." /SD IDOK
  Abort
  done:
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "${BASE}"
  ; A just-closed Windows process can hold the executable for a moment.
  ; Wait at most three seconds before failing, without touching any other file.
  StrCpy $1 12
  tryRemoveExecutable:
  ClearErrors
  Delete "$INSTDIR\app\Atlas Dashboard.exe"
  IfErrors 0 removedExecutable
  StrCmp $1 0 stillOpen
  Sleep 250
  IntOp $1 $1 - 1
  Goto tryRemoveExecutable
  stillOpen:
  MessageBox MB_ICONSTOP "Close Atlas before uninstalling." /SD IDOK
  Abort
  removedExecutable:
  !include "manifest.nsh"
  RMDir "$INSTDIR\app"
  ReadRegDWORD $0 HKCU "${KEY}" "Shortcut"
  StrCmp $0 1 0 +2
  Delete "$DESKTOP\Atlas Dashboard.lnk"
  Delete "$SMPROGRAMS\Atlas Dashboard.lnk"
  DeleteRegKey HKCU "${KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
