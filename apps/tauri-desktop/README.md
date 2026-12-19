# afklivedesk-tauri-desktop

Tauri v2 shell for AFK LiveDesk: a lightweight native window that supervises the Bun server as a
sidecar process, shows the dashboard, lives in the system tray and registers the soundboard's global
shortcuts natively (no keyboard focus required, no console window).

It replaced the Electron app (`apps/desktop`), which has since been removed from the repo.

## Run in development

```sh
bun install          # once, at the repo root (installs @tauri-apps/cli)
bun run tauri:dev    # from the repo root, or `bun run dev` here
```

The first compile downloads the Tauri crates and takes a few minutes; afterwards it is incremental.

In dev the sidecar is launched as `bun --conditions=@afklivedesk/source packages/server/src/bin.ts --static
examples/overlays`, so no packaging step is needed. The server listens on **127.0.0.1:8090** by default —
deliberately different from the CLI server's 8080 (`bun run dev`) so both can run side by side.

## Behavior

1. Spawns the server sidecar (resolved in this order: `AFKLIVEDESK_SIDECAR` file → `afklivedesk-server[.exe]` next
   to the app executable, as installed by `bundle.externalBin` → the same name in the bundled resources or
   `resources/bin/` → `bun` + `packages/server/src/bin.ts` for development).
2. Polls `GET /api/health` (up to 30 s) before opening the window, then loads
   `http://127.0.0.1:<port>/multichat.html` in the webview.
3. Reads `GET /api/soundboard` and registers every pad shortcut (e.g. `Ctrl+Shift+1`, `Alt+F7`) as a native
   global shortcut; on press it POSTs `/api/soundboard/:id/play` without touching window focus. The list is
   refreshed every 10 s and from the tray's _Recargar atajos_ item.
4. Single instance: a second launch (for example from the desktop or Start-menu shortcut) restores the existing
   main window — hidden in the tray, minimized, or closed — and focuses it instead of starting another server.
   Left-clicking the tray icon or choosing _Abrir panel_ uses the same restore path.
5. Closing the dashboard (X / Alt+F4) hides it to the tray; the sidecar, hidden audio player and global shortcuts
   keep running. Only an explicit full exit (tray _Salir_ or installing an update) unregisters the global
   shortcuts, shuts down the relays, stops the sidecar and closes the single-instance lock. A Windows Job Object
   with kill-on-close also tears down the sidecar and its children if the shell crashes or is force-closed.

Server data lives in the platform app-data directory for `app.afklivedesk.desktop` (`%APPDATA%\app.afklivedesk.desktop`
on Windows), separate from the command-line server's `~/.afklivedesk` data.

## Build the installer

```sh
bun run tauri:sidecars      # cargo --release + bun build --compile, staged into
                            # src-tauri/binaries/ with the target-triple suffix Tauri
                            # requires (afklivedesk-server-x86_64-pc-windows-msvc.exe,
                            # afklivedesk-native-x86_64-pc-windows-msvc.exe)
bun run tauri:build         # NSIS + MSI bundles land in src-tauri/target/release/bundle/
```

`tauri:sidecars` runs `cargo build --release -p afklivedesk-native`, builds the client, embeds the dashboard
and overlays into the standalone server (`scripts/embed-assets.ts`) and copies both binaries into
`src-tauri/binaries/` (gitignored).

### Installed layout and resource resolution

`tauri.conf.json` declares `bundle.externalBin` (`binaries/afklivedesk-server`, `binaries/afklivedesk-native`)
and `bundle.resources` (`packages/server/vendor` → `vendor`). Tauri strips the target-triple suffix at
bundle time and installs, side by side with the app executable:

```
<install dir>/
├── AFK LiveDesk.exe        (Tauri shell)
├── afklivedesk-server.exe           (standalone Bun server; overlays and /afklivedesk.js are embedded)
├── afklivedesk-native.exe           (Piper TTS + ZIP accelerator; nativeEngine.ts finds it as a sibling)
└── vendor/                      (piper/ runtime + voices/*.onnx; PiperTts.ts falls back to the
                                  executable directory when the repo-relative path is absent)
```

Because the overlays are baked into `afklivedesk-server.exe`, no `examples/overlays` resource is needed. The
`AFKLIVEDESK_NATIVE_BIN`, `AFKLIVEDESK_PIPER_DIR` and `AFKLIVEDESK_VOICES_DIR` environment variables still override
those locations. The data directory is passed explicitly by the shell (`--data-dir`, `%APPDATA%` for
`app.afklivedesk.desktop`).

The shell opens two webviews: the dashboard (`main`) and a hidden `player` that loads
`/overlays/actions.html?app=1&visuals=0&obs=0`. The player is what turns rule TTS and sounds into audio;
keep it alive. WebView2 autoplay is enabled for every webview by adding
`--autoplay-policy=no-user-gesture-required` to `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`, and background
timer/renderer throttling is disabled so the hidden player keeps playing.

Prerequisites on Windows: Rust with the MSVC toolchain (Build Tools for Visual Studio, "Desktop development
with C++") and the WebView2 runtime (bootstrapped by the installer).

### Startup diagnostics on second machines

The release executable has no console (`windows_subsystem = "windows"`), so a startup failure used to be an
invisible double-click that did nothing. `src-tauri/src/startup.rs` now makes every failure path explicit:

- A panic hook logs to `%LOCALAPPDATA%\app.afklivedesk.desktop\logs\desktop-startup.log` and shows a Windows
  message box with the reason and the log path.
- Before any window is built, the app checks the two runtime prerequisites: the **WebView2 runtime** (the
  `EdgeUpdate\Clients\{F3017226-…}` client key under HKLM/HKCU in both registry views, plus
  `Microsoft\EdgeWebView\Application\<version>\msedgewebview2.exe` as a filesystem fallback) and the **MSVC CRT**
  (`vcruntime140.dll` in System32, shipped by the Visual C++ 2015-2022 redistributable). Missing pieces produce a
  localized dialog with direct download links instead of a silent exit.
- A packaged build that cannot find `afklivedesk-server.exe` beside it reports that the install is incomplete
  (copying only the `.exe` skips the sidecar) — the `bun`-from-checkout fallback only exists in dev builds.
- Sidecar boot itself keeps streaming diagnostics to the loading screen (`web/index.html`): port attempts,
  captured stdout/stderr, exit code, and a _Reintentar_ button.

Unsigned installers trigger SmartScreen "unknown publisher" warnings on machines that never saw the file; that
is an OS reputation prompt (More info → Run anyway), not a crash. Code-signing the binaries removes it.

## Environment variables

| Variable               | Default | Meaning                                         |
| ---------------------- | ------- | ----------------------------------------------- |
| `AFKLIVEDESK_DESKTOP_PORT` | `8090`  | Loopback port for the sidecar and window URL    |
| `AFKLIVEDESK_SIDECAR`      | —       | Path to a prebuilt server binary                |
| `AFKLIVEDESK_BUN`          | `bun`   | Bun executable used by the development fallback |
