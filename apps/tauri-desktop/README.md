# afklivedesk-tauri-desktop

Aplicación de escritorio de AFK Live Desk en Tauri v2. Supervisa el servidor local, muestra el panel y aporta la
bandeja del sistema, el HUD flotante, el audio nativo, los atajos globales, la transmisión RTMP y el actualizador.

## Desarrollo

Requiere Rust con la cadena MSVC (Build Tools de Visual Studio) y WebView2.

```sh
bun install         # en la raíz del repositorio
bun run tauri:dev
```

En desarrollo el servidor se ejecuta con `bun` desde `packages/server/src/bin.ts` en `127.0.0.1:8090`.

## Funcionamiento

1. Lanza el servidor: `AFKLIVEDESK_SIDECAR`, luego `afklivedesk-server.exe` junto al ejecutable y, solo en
   desarrollo, `bun`.
2. Espera hasta 30 s a `GET /api/health` y carga `/multichat.html`.
3. Registra los atajos de `GET /api/soundboard` y los refresca cada 10 s.
4. Mantiene una sola instancia. Cerrar la ventana la oculta en la bandeja; **Salir** detiene todo. Un Job Object de
   Windows cierra los procesos hijos si la aplicación falla.

Abre las ventanas `main`, `player` (oculta, `/app/audio-player.html`) y `hud-overlay`. Los datos van en
`%APPDATA%\app.afklivedesk.desktop`.

## Instaladores

```sh
bun run tauri:sidecars   # compila los binarios en src-tauri/binaries/
bun run tauri:build      # .exe y .msi en target/release/bundle/
```

`tauri:sidecars` incrusta el panel y los overlays en el servidor. Estructura instalada:

```text
<carpeta de instalación>/
├── AFK Live Desk.exe
├── afklivedesk-server.exe
├── afklivedesk-native.exe
├── ffmpeg.exe
└── vendor/                 # Piper y voces
```

## Diagnóstico de arranque

`src-tauri/src/startup.rs` comprueba WebView2 y el runtime de Visual C++, avisa si falta el servidor y registra
los fallos en `%LOCALAPPDATA%\app.afklivedesk.desktop\logs\desktop-startup.log`. La pantalla de carga
(`web/index.html`) muestra la salida del servidor y un botón para reintentar.

## Variables de entorno

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `AFKLIVEDESK_DESKTOP_PORT` | `8090` | Puerto local |
| `AFKLIVEDESK_SIDECAR` | | Ruta a un binario del servidor |
| `AFKLIVEDESK_BUN` | `bun` | Ejecutable de Bun en desarrollo |
| `AFKLIVEDESK_FFMPEG_PATH` | | Ruta a `ffmpeg.exe` |
| `AFKLIVEDESK_NATIVE_BIN` | | Ruta al motor nativo |
| `AFKLIVEDESK_PIPER_DIR` | `vendor/piper/piper` | Carpeta de Piper |
| `AFKLIVEDESK_VOICES_DIR` | `vendor/voices` | Carpeta de voces |
