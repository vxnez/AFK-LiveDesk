; AFK Live Desk - Instalador nativo de escritorio (NSIS)
; Genera AFK-LiveDesk-Setup.exe con acceso directo Inicio/Escritorio,
; desinstalador, metadatos de version y actualizacion in situ.

!define APP_NAME "AFK Live Desk"
!define APP_PACKAGE "AFK-LiveDesk"
!define APP_EXE "afklivedesk-native-desktop.exe"
!define SERVER_EXE "afklivedesk-server-x86_64-pc-windows-msvc.exe"
!define FFMPEG_EXE "ffmpeg.exe"
!define VERSION "0.1.0"
!define PUBLISHER "AFK Live Desk"
!define HELP_URL "https://github.com/vxnez/AFK-LiveDesk"
!define UPDATE_URL "https://github.com/vxnez/AFK-LiveDesk/releases"

!define INSTALL_REG_KEY "Software\AFK Live Desk"
!define INSTALL_REG_VALUE_NAME "InstallPath"

!include "MUI2.nsh"
!include "x64.nsh"

!define STAGING_DIR "."
!define OUT_FILE "${APP_PACKAGE}-Setup.exe"

Name "${APP_NAME} ${VERSION}"
OutFile "${OUT_FILE}"
InstallDir "$PROGRAMFILES64\${APP_PACKAGE}"
InstallDirRegKey HKLM "${INSTALL_REG_KEY}" "${INSTALL_REG_VALUE_NAME}"
RequestExecutionLevel admin
ShowInstDetails show
ShowUninstDetails show

VIProductVersion ${VERSION}
VIAddVersionKey ProductName "${APP_NAME}"
VIAddVersionKey ProductVersion "${VERSION}"
VIAddVersionKey FileVersion "${VERSION}"
VIAddVersionKey CompanyName "${PUBLISHER}"
VIAddVersionKey LegalCopyright "Copyright (C) AFK Live Desk. MIT licensed."
VIAddVersionKey FileDescription "${APP_NAME} instalador"

!define MUI_PAGE_HEADER_TEXT "Bienvenido al instalador de ${APP_NAME}"
!define MUI_PAGE_HEADER_SUBTITLE "${APP_NAME} se instalara en su equipo."

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_WELCOME
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH

!insertmacro MUI_LANGUAGE "Spanish"

Section "Instalacion" SecMain
    SetOutPath "$INSTDIR"
    SetOverwrite on

    File "${STAGING_DIR}\${APP_EXE}"
    File "${STAGING_DIR}\${SERVER_EXE}"
    File "${STAGING_DIR}\${FFMPEG_EXE}"

    WriteRegStr HKLM "${INSTALL_REG_KEY}" "${INSTALL_REG_VALUE_NAME}" "$INSTDIR"
    WriteRegStr HKLM "${INSTALL_REG_KEY}" "Version" "${VERSION}"

    WriteUninstaller "$INSTDIR\Uninstall.exe"

    CreateShortCut "$SMPROGRAMS\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
    CreateShortCut "$DESKTOP\${APP_NAME}.lnk" "$INSTDIR\${APP_EXE}" "" "$INSTDIR\${APP_EXE}" 0
SectionEnd

Section Uninstall
    Delete "$SMPROGRAMS\${APP_NAME}.lnk"
    Delete "$DESKTOP\${APP_NAME}.lnk"

    Delete "$INSTDIR\${APP_EXE}"
    Delete "$INSTDIR\${SERVER_EXE}"
    Delete "$INSTDIR\${FFMPEG_EXE}"
    Delete "$INSTDIR\Uninstall.exe"

    DeleteRegKey HKLM "${INSTALL_REG_KEY}"
    RMDir "$INSTDIR"
SectionEnd

Function .onFinish
    MessageBox MB_OK "La instalacion de ${APP_NAME} ha finalizado. Ejecute ${APP_NAME} desde Inicio o el Escritorio."
FunctionEnd
