Unicode true
!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "StrFunc.nsh"
${StrStr}
${UnStrStr}
!ifndef VERSION
  !error "VERSION required"
!endif
!ifndef PAYLOAD
  !error "PAYLOAD required"
!endif
!ifndef OUTPUT
  !error "OUTPUT required"
!endif
Name "Aurora"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Aurora"
InstallDirRegKey HKCU "Software\Aurora" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID lzma
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Aurora"
VIAddVersionKey "FileDescription" "Aurora production installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Aurora contributors"
!define MUI_ABORTWARNING
!define MUI_ICON "..\..\assets\brand\app-icon.ico"
!define MUI_UNICON "..\..\assets\brand\app-icon.ico"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\versions\${VERSION}\aurora-veil-x86_64-pc-windows-msvc.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Agregar Aurora al escritorio"
!define MUI_FINISHPAGE_RUN_FUNCTION CreateDesktopShortcut
!define MUI_FINISHPAGE_SHOWREADME "$INSTDIR\versions\${VERSION}\aurora-veil-x86_64-pc-windows-msvc.exe"
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Abrir Aurora al finalizar"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION LaunchAurora
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Spanish"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "Aurora requires 64-bit Windows."
    SetErrorLevel 1
    Abort
  ${EndIf}
  SetShellVarContext current
  nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq aurora-veil-x86_64-pc-windows-msvc.exe" /NH /FO CSV'
  Pop $0
  Pop $1
  ${StrStr} $2 $1 "aurora-veil-x86_64-pc-windows-msvc"
  ${If} $0 != 0
  ${OrIf} $2 != ""
    MessageBox MB_ICONSTOP "Close Aurora before installing or updating. If it is already closed, check that Windows tasklist is available."
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd


!define WEBVIEW_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Function CheckWebView
  SetRegView 32
  ReadRegStr $3 HKCU "${WEBVIEW_KEY}" "pv"
  ${If} $3 == ""
  ${OrIf} $3 == "0.0.0.0"
    ReadRegStr $3 HKLM "${WEBVIEW_KEY}" "pv"
  ${EndIf}
FunctionEnd
Function EnsureWebView
  Call CheckWebView
  ${If} $3 == ""
  ${OrIf} $3 == "0.0.0.0"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File /oname=MicrosoftEdgeWebview2Setup.exe "${WEBVIEW}"
    ; The bootstrapper must have a valid Microsoft signature before executing.
    nsExec::ExecToStack `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "$$s=Get-AuthenticodeSignature -LiteralPath '$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe'; if ($$s.Status -eq 'Valid' -and $$s.SignerCertificate.Subject -match 'O=Microsoft Corporation') { exit 0 } else { exit 1 }"`
    Pop $0
    Pop $1
    ${If} $0 != 0
      MessageBox MB_ICONSTOP "Cannot verify the Microsoft WebView2 installer. Install WebView2 from Microsoft and try again."
      SetErrorLevel 1
      Abort
    ${EndIf}
    DetailPrint "Installing Microsoft WebView2 Runtime (Internet required)..."
    ExecWait '"$PLUGINSDIR\MicrosoftEdgeWebview2Setup.exe" /silent /install' $0
    Call CheckWebView
    ${If} $3 == ""
    ${OrIf} $3 == "0.0.0.0"
      MessageBox MB_ICONSTOP "WebView2 Runtime is required. Install it from Microsoft, then run Aurora setup again."
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
FunctionEnd

Function CreateDesktopShortcut
  SetShellVarContext current
  CreateShortCut "$DESKTOP\Aurora.lnk" "$INSTDIR\versions\${VERSION}\aurora-veil-x86_64-pc-windows-msvc.exe" "" "$INSTDIR\versions\${VERSION}\aurora-veil.ico" 0
FunctionEnd

Function LaunchAurora
  Exec '"$INSTDIR\versions\${VERSION}\aurora-veil-x86_64-pc-windows-msvc.exe"'
FunctionEnd

Section "Aurora" SEC_APP
  Call EnsureWebView
  SetShellVarContext current
  SetOutPath "$INSTDIR\versions\${VERSION}"
  SetOverwrite on
  ClearErrors
  File "${PAYLOAD}/aurora-veil-x86_64-pc-windows-msvc.exe"
  File "${PAYLOAD}/aurora-veil-x86_64-pc-windows-msvc.dll"
  File /oname=aurora-veil.ico "..\..\assets\brand\app-icon.ico"
  ${If} ${Errors}
    MessageBox MB_ICONSTOP "The application files could not be installed. Existing shortcuts and user data have been preserved."
    SetErrorLevel 1
    Abort
  ${EndIf}
  /* El icono en la raíz, además del que va junto a la versión: los accesos
     apuntan a uno u otro según de qué versión vengan, y un acceso que apunta a
     un archivo que no existe se dibuja sin icono. */
  SetOutPath "$INSTDIR"
  File /oname=aurora-veil.ico "..\..\assets\brand\app-icon.ico"
  SetOutPath "$INSTDIR\versions\${VERSION}"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Aurora"
  CreateShortCut "$SMPROGRAMS\Aurora\Aurora.lnk" "$INSTDIR\versions\${VERSION}\aurora-veil-x86_64-pc-windows-msvc.exe" "" "$INSTDIR\versions\${VERSION}\aurora-veil.ico" 0
  CreateShortCut "$SMPROGRAMS\Aurora\Uninstall Aurora.lnk" "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "Software\Aurora" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Aurora" "Version" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora" "DisplayName" "Aurora"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora" "Publisher" "Aurora"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora" "NoRepair" 1
SectionEnd

Function un.onInit
  nsExec::ExecToStack '"$SYSDIR\tasklist.exe" /FI "IMAGENAME eq aurora-veil-x86_64-pc-windows-msvc.exe" /NH /FO CSV'
  Pop $0
  Pop $1
  ${UnStrStr} $2 $1 "aurora-veil-x86_64-pc-windows-msvc"
  ${If} $0 != 0
  ${OrIf} $2 != ""
    MessageBox MB_ICONSTOP "Close Aurora before uninstalling."
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd

Section "Uninstall"
  SetShellVarContext current
  Delete "$SMPROGRAMS\Aurora\Aurora.lnk"
  Delete "$SMPROGRAMS\Aurora\Uninstall Aurora.lnk"
  RMDir "$SMPROGRAMS\Aurora"
  RMDir /r "$INSTDIR\versions"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aurora"
  DeleteRegKey HKCU "Software\Aurora"
  ; Ledger, history, preferences and OS credential-store entries are user data.
  ; They are deliberately outside INSTDIR and are never removed here.
SectionEnd
