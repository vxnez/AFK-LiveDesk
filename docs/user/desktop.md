# Desktop app

> **AFK LiveDesk** incluye Twitch, un chat unificado, un dashboard propio y
> control de escenas de OBS por WebSocket. Ver
> [multichat.md](./multichat.md) para el instalador de Windows, la configuración
> y las limitaciones conocidas. Las notas siguientes describen el dashboard
> incluido.

The desktop app is a Tauri v2 shell (`apps/tauri-desktop`, Rust + WebView2). It starts the afklivedesk server as a
sidecar process on `127.0.0.1:8090` and shows the Multichat dashboard in its window. OBS browser sources keep
working while the app is open.

## Install

Download the Windows NSIS installer or MSI from [GitHub Releases](https://github.com/vxnez/AFK-LiveDesk/releases)
or build it locally (see [Build it yourself](#build-it-yourself)): `bun run tauri:sidecars` then
`bun run tauri:build` produce an NSIS installer and an MSI under
`apps/tauri-desktop/src-tauri/target/release/bundle/`. The builds are not code-signed yet, so Windows SmartScreen
warns when you run them. Click **More info**, then **Run anyway**.

Your data lives in `%APPDATA%\app.afklivedesk.desktop` (server state, media, settings), separate from the
command-line server's directory.

The app is single-instance: starting it a second time from a desktop or Start-menu shortcut restores the
existing window (hidden in the tray, minimized, or closed) and brings it to the front. Closing the dashboard with
X or Alt+F4 hides it to the tray, so the sidecar, OBS overlays and soundboard shortcuts keep running. Left-click the
tray icon or choose **Abrir panel** to bring it back; choose **Salir** for a full exit that stops the sidecar and
unregisters the shortcuts. The tray menu also includes **Recargar atajos** to reload the soundboard global shortcuts.

## Port 8090

The app serves on `127.0.0.1:8090`, deliberately different from the command-line server's 8080 so both can run
side by side. Set `AFKLIVEDESK_DESKTOP_PORT` to change it. If the sidecar cannot bind the port, the window shows an
error; free the port or change the variable.

## Stable or canary

The app has an in-app updater under **Configuración → Actualizaciones**. The panel shows the installed version,
the install channel when the version tag names one, and the GitHub account `vxnez` that publishes the app. **Buscar
en ambos canales** checks official stable releases and Canary pre-releases. Switching the followed channel is
allowed only when that channel already has a published release. The app shows the release notes and verifies the
published SHA-256 digest when available before installing. Release tags follow
`<channel>-<YYYYMMDD>-<update-slug>-<HHMM>` (for example `stable-20261223-1-2-0-c315985-1100` or
`canary-20261223-1-2-0-c315985-1045`); see [the release runbook](../operations/release.md) for the maintainer flow.
You can also download installers from [GitHub Releases](https://github.com/vxnez/AFK-LiveDesk/releases).

## Dashboard

The dashboard is the view to keep open while you're live. It shows who's live and the room's numbers at the top,
your chat in the middle, and gifts on the right. Likes, joins and other noise stay out of it.

The desktop interface opens with the **Oscuro** theme by default. Settings also offers Claro, Papel, Medianoche, Bosque, Brasa and Contraste, plus an accent color. The chosen theme, accent, compact chat mode and message timestamps are stored on this computer and restored on launch.
The saved preference is applied before first paint on the loading screen and dashboard, with a dark fallback if
storage is unreadable, so there is no initial theme flash. Glass effects are kept to one `backdrop-filter` layer per
level, and shimmer/pulse animations run as compositor-only transforms and opacity on pseudo-elements.

- **Filters** (above the chat): show everyone, only followers, or only friends (people you follow back). The
  Filters button opens the rest: hide strangers with fewer than a set number of followers, hide messages with
  certain words, show gifts and follows in the chat, and the Silenced list. Moderators and your own messages always show. Gifts and new subscribers stand out in the chat, and
  follows can be turned on.
- **Gifts** (right column): the latest gifts, newest first, your top gifters, and the coins so far. Big gifts are
  highlighted.
- **Goal** (top of the right column): the streamer's latest LIVE goal, with progress bars and the top three
  contributors. It appears once a goal arrives during the session, and stays hidden until then.
- **Gifter levels**: chat rows show a viewer's gifter level as a small "Lv 36" badge, when TikTok sends it. Level 30
  and up stands out.
- **Resize the right column** by dragging its left edge. Double-click the edge to reset it. With the keyboard, tab to
  the edge and use the arrow keys. The width is remembered.
- **Silence** (the eye button on a message): hides that person in afklivedesk only. They can still chat on TikTok, and
  everyone else still sees their messages. Undo it from the Silenced list under Filters.
- **Preview** (the video button, top right): plays your stream the way viewers see it, a few seconds behind. It's
  muted until you turn the sound on.

afklivedesk doesn't log in to TikTok, so it can't delete comments or block people. Do that in TikTok LIVE Studio or the
TikTok app, or ask a moderator.

## Going LIVE on TikTok (RTMP)

The **Go LIVE** tab streams your OBS output to TikTok through two local RTMP relays (127.0.0.1:19350 horizontal,
127.0.0.1:19351 vertical). Everything the connector does is read-only except creating, updating, pausing and
finishing your own room; it never uses third-party signing services.

1. **Session.** Get a `cookies.json` from the QR panel, an existing TikTok LIVE Studio install, or the built-in
   login window. Only the path is stored, never the cookie values.
2. **Signing SDK.** The app keeps a local copy of TikTok's own `webmssdk.js` (used to sign its API calls). The
   **Actualizar SDK** button refreshes it automatically; the guided setup card shows each prerequisite (session,
   SDK, ffmpeg, account eligibility) with its state.
3. **Stream setup.** Title and category are required. The Category field lists TikTok's own LIVE catalog and sends the exact `hashtag_id` LIVE Studio uses. A local
   fallback catalog appears only when that lookup fails. The Game field shows TikTok recommendations as soon as it
   is focused, then searches the same catalog; a numeric `game_tag_id` can still be typed manually. Region sends
   `priority_region`. Age restriction and replay are sent on room create. The room uses the studio-shaped request
   body (with an automatic fallback to the legacy request if TikTok rejects it). The setup guide stays at the top of
   the panel.
4. **Dual layout (horizontal + vertical).** When you check eligibility, the app also reads the studio probe
   `game/basic/create_info?scene=1`. If TikTok reports `allow_multi_stream` for your account the switch is
   announced as enabled; when it explicitly reports it off, the switch is disabled before starting so you never
   open a room that cannot carry the second signal. The final word is always the room response: if TikTok does
   not grant the vertical pair, the stream continues landscape-only and the panel says so.
5. **OBS.** Add a custom output pointing at the horizontal relay (key `landscape`), and a second output at the
   vertical relay (key `portrait`) when dual layout is on. Use H.264 + AAC; the relay copies the stream without
   re-encoding.
6. **Safety.** The **Seguridad de la cuenta** card shows TikTok's own violation list (active and history) with
   room, violation, reason and time window, refreshed on demand and after each eligibility check. It is
   read-only; appeals stay in TikTok.
7. **Pause and resume.** **Pause** sends the same `room/ping/anchor` status LIVE Studio uses: the room stays open
   on TikTok, the local relays stop, and the keep-alive switches to the paused cadence. **Resume** reopens the
   relays with the same stream keys (kept in memory only, never written to disk) and returns the room to the
   live cadence. Pause needs the room's paired stream id; if TikTok did not grant one the panel disables pause
   and you end the stream instead. A paused session survives nothing else: restarting the app ends it.
8. **End LIVE.** Ending stops the relays, then calls TikTok's finish endpoints and **confirms the room actually
   closed** by reading it back (`room/info`, with one `anchor` status-4 retry when a stream id is paired). When
   closure is confirmed the panel says so; when TikTok refuses or the room is still open afterwards, the panel
   keeps the room id and tells you to end the LIVE manually in TikTok LIVE Studio. Errors never carry cookies,
   tokens or stream keys.

**ffmpeg resolution.** The app checks the bundled `ffmpeg.exe` next to the executable first, then
`AFKLIVEDESK_FFMPEG_PATH`, PATH and common installs (WinGet, Scoop, Chocolatey, Kdenlive, Stremio). Each candidate
must be a PE/x64 binary that answers `-version`. The bundled build is a Windows x86_64 copy-only binary for the
existing relay command (`-c copy`, FLV, RTMP and RTMPS). Packaging copies that same file over `vendor/ffmpeg.exe`
after the vendor assets are restored, so the relay still finds it. If `%LOCALAPPDATA%\AFK LiveDesk\ffmpeg.exe` is invalid, it is moved
to `%LOCALAPPDATA%\AFK LiveDesk\quarantine\` (never deleted) and the search continues. The Go LIVE diagnostics show
the sanitized path and state, with a one-click copy of an `AFKLIVEDESK_FFMPEG_PATH` example; set the variable to the
full `ffmpeg.exe` path and restart the app if no valid build is found automatically.

The panel does not offer Mobile or TV client modes. Those modes need third-party signing services, which this
project does not use. Room requests run on the web client only.

## Floating HUD

The app can open a small transparent window that stays on top while you work in another app. It shows the viewer
platforms that are live, viewer counts, like totals and the live feed, and it can appear automatically when you minimize the main window. You set
it up in the dashboard, in the sidebar section **HUD Flotante**, and the section also has the buttons to refresh
or restart the window. See [overlays.md](./overlays.md#floating-hud-overlayshudhtml) for the options.

HUD events are sent directly to the `hud-overlay` window. Geometry saves are debounced by 300 ms through a single
saver worker, with an immediate flush when the HUD closes, hides or exits. Global soundboard shortcuts are handled
by a single worker and refreshed periodically.

## Using it with OBS

The app serves the same dashboard and overlays as the command-line server, at http://127.0.0.1:8090/. Use the
URLs in [overlays.md](./overlays.md).

## Sounds and speech

The dashboard's webview plays action sounds and text-to-speech through your computer's speakers or default audio
output. You don't click anything to enable it, and you don't set anything up in OBS. To hear it on your stream,
capture the computer's audio: with TikTok LIVE Studio or OBS's desktop-audio capture, or by streaming from a phone
with the sound from the room. Soundboard pads can also be fired from anywhere with their global keyboard
shortcuts, registered by the Tauri shell and refreshed periodically.

- **Sidebar controls:** the bottom of the sidebar has them on every page, and **Settings → Sounds** has the same
  controls. The switch turns sounds and speech on or off, and the slider sets the volume. While an action is playing or waiting, a chip shows its name and how
  many are queued. **Skip** stops the action that's playing and moves to the next one. **Clear** drops everything
  waiting and stops what's playing, for when chat spams speech.
- **OBS:** use the Actions player link from **Overlays**. The app plays sounds and speech, so the link leaves them
  out (`sounds=0&speech=0`) and OBS shows only pictures, GIFs, videos and scene switches. To have OBS play sounds and
  speech too, turn on **OBS plays sounds and speech too** in the Actions player's settings on **Overlays**, and turn off app
  sound in the sidebar.
- **Links:** web links open in your default browser.

## Static assets and desktop security

Large static `.html`, `.css` and `.js` files (1 KiB or more) are served with `ETag` and `Last-Modified`, answer
conditional requests with `304`, and negotiate `br`/`gzip` with `Vary: Accept-Encoding` while keeping the existing
CSP and security headers. Uploaded `/media` files keep their immutable cache policy and are not recompressed.

The Tauri configuration keeps `app.security.csp` as `null` so the local loading page's inline script/style and the
injected `bridge_script` continue to work. The `main`, `player` and `hud-overlay` windows remain allowed for
loopback `127.0.0.1`/`localhost` origins in `capabilities/default.json`. The server's static CSP still allows
`'unsafe-inline'` because the overlay and dashboard HTML pages use inline scripts and styles.

## Build it yourself

From a checkout:

```sh
bun install
bun run tauri:sidecars   # builds the server + native sidecars into src-tauri/binaries/
bun run tauri:dev        # runs the app against the repo server
bun run tauri:build      # NSIS + MSI under src-tauri/target/release/bundle/
```

Details, environment variables and the installed layout are in
[apps/tauri-desktop/README.md](../../apps/tauri-desktop/README.md) and
[the release runbook](../operations/release.md).
