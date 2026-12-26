# Overlays

The example overlays are plain HTML pages with no build step. The server serves them at `/overlays/`. The easiest
way to get one is the **OBS Studio** page (sidebar → OBS Studio, or `/multichat.html#obs`). It shows every
overlay with a
live preview, and you can copy its URL, change its options, and send test events to see the previews react. The
overlays are in [`examples/overlays`](../../examples/overlays) if you want to copy one.

Every overlay takes `username` (required, unless you use `demo`) and `token` (only if the server runs with
`--token`). The other options are listed below.

## Set up OBS

1. Run afklivedesk, with the desktop app or `npx afklivedesk`.
2. In OBS, add a **Browser Source** and paste an overlay URL. Copy it from the OBS Studio page, or write it by
   hand,
   for example `http://127.0.0.1:8080/overlays/chat.html?username=yourname`.
3. Set the source size to something like 1920×1080. Tick **Shutdown source when not visible** if you don't
   want the connection to stay open while the source is hidden.

To check an overlay without going live, use `username=demo`. It shows fake events.

## Overlay appearance

The **OBS Studio** page of the dashboard has an **Overlay appearance** panel. Pick Chat, Alerts, Goal, Ranking, Poll, Wheel or Redes sociales, and the controls edit only that overlay. The live preview stays visible while you edit.
Overlay URLs stay fixed and canonical: copying or displaying an OBS URL never appends or rewrites `ov_*` appearance
parameters when you edit a control, so Browser Sources already added to OBS do not need a new URL. On load, every overlay
hydrates the persisted `obs.appearance` from `GET /api/multichat/status` (the same appearance is included in
`/ws/multichat` `snapshot` / `status` messages, including its `obs.overlayProfiles` profile), then receives live updates through `/ws/multichat` (`settings.update`),
iframe `postMessage`, and the `afklivedesk:appearance` `BroadcastChannel`. The dashboard sends each change to the server
(`PUT /api/multichat/settings/obs`), broadcasts it over `/ws/multichat` (`settings.update`) and to open previews
(iframe `postMessage` and `BroadcastChannel`), so all devices stay in sync. The live preview iframe is **never
reloaded** by an appearance change — tokens are pushed into the running document, so test events and continuous
tests keep flowing while you tweak the look. Use the **Copy full URL** button in the preview toolbar to copy the fixed
URL of the overlay currently shown in the preview (per-overlay options only, without appearance parameters).
Each overlay keeps its own profile inside the shared appearance preset. Resetting **Ancho máximo** or **Alto máximo**
stores `null` to mean “sin límite”; server saves accept that value and status snapshots hydrate it for OBS Browser Sources.

Every overlay still accepts the same 10 parameters in its URL if you intentionally want to override fields for one
Browser Source; explicit `ov_*` parameters stay pinned for that page while the other fields keep following live server
updates. Leave them out to use the saved appearance automatically. Overlays and the floating HUD use a fixed neutral
semi-transparent glass surface that never switches with the desktop app's Light/Dark theme, so they stay legible over
any stream background. The legacy `ov_theme` parameter is accepted for old URLs but ignored.

Glass is intentionally controlled: only level-1 surfaces use a single `backdrop-filter`, while nested controls avoid
stacked filters so OBS and WebView2 stay fluid. The default look keeps that blur. **Cristal ligero** on the appearance
panel sets `glassLight` and drops `backdrop-filter` while leaving the translucent colors unchanged. An explicit
`ov_glass_light=1` URL override pins the lighter mode for one Browser Source. Appearance edits continue to be pushed into the running document
without reloading the iframe or changing its URL, and the canonical OBS URL contract stays fixed. Large static
overlay assets (`.html`, `.css`, `.js` of 1 KiB or more) use `ETag`/`Last-Modified`, conditional `304` responses and
`br`/`gzip` negotiation without changing their URLs.

| Param              | Default   | Meaning                                                        |
| ------------------ | --------- | -------------------------------------------------------------- |
| `ov_opacity`       | `1`       | Global canvas opacity, `0` to `1`                               |
| `ov_translucent`   | `0.86`    | Card/panel surface opacity (glass alpha), `0` to `1`            |
| `ov_transparent`   | `1`       | `1` = transparent canvas for OBS Browser Sources                |
| `ov_blur`          | `20`      | Glass backdrop blur in `px`, `0` to `100`                       |
| `ov_radius`        | `16`      | Corner radius in `px`, `0` to `50`                              |
| `ov_border_opacity`| `0.14`    | Visibility of the border on glass surfaces, `0` to `1`          |
| `ov_shadow`        | `0.12`    | Shadow strength/depth, `0` to `1`                               |
| `ov_density`       | `1`       | Layout density multiplier, `0.5` (compact) to `2` (spacious)    |
| `ov_font_scale`    | `1`       | Global text size multiplier, `0.75` to `1.5`                    |
| `ov_accent`        | `#334155` | Accent colour, six-digit hex `#rrggbb` (no gradients)           |

Example: `/overlays/chat.html?username=yourname&max=8&ov_opacity=0.9&ov_accent=%2322c55e`

**Controls:** each of the 10 properties is a compact card in a sectioned dashboard (opacity, surface
translucency, background transparency, glass blur, radius, border opacity, shadow, density, font scale, accent)
with a slider, an editable numeric stepper with its bounds printed, and a `↺` button that resets that single
property to its default; **Reset all** in the panel header restores every default at once. The **Overlay preview**
card above is the single live preview: its tabs (Chat, Alerts, Goal, Leaderboard, Poll, Wheel, Redes sociales) switch one iframe
that receives every test event, the continuous test and all live appearance updates.

**Presets:** the preset row saves the current 10 parameters under a name, applies a saved preset, deletes it, or
exports/imports all presets as JSON. Presets are stored in `localStorage` and in the server settings
(`obs.appearancePresets`), so they follow you across browsers/devices.

**Current appearance export/import:** the **Export appearance** and **Import appearance** buttons download/load the
current 10-parameter configuration as JSON (with `version`, `type: "appearance"` and `timestamp` metadata). Letting
one streamer share a look with another is just that file.

**Per-overlay parameters:** the selected overlay's card keeps that overlay's own options (see the tables
further down). Switching overlays changes both the preview and the options shown beside it.

## OBS Studio page

Open **OBS Studio** in the sidebar (`/multichat.html#obs`). The live preview stays on screen while you edit the
selected overlay (the overlay at its real size, scaled down):

- **Copy URL** copies the OBS URL for that overlay. **Open in browser** opens the same URL.
- **Customize** on a URL card selects that overlay. Changing an option updates the preview and the URL. The URL includes only the
  options you've changed from the defaults below, plus `username` and `token`.
- **Send test event** sends a fake chat message, gift, follow, share, subscribe or like to your
  username, so you can see the preview react without going live.

Your options are saved in this browser, so they're still there after a reload. The previews are always silent.

## Chat: `/overlays/chat.html`

| Param      | Default | Meaning                                            |
| ---------- | ------- | -------------------------------------------------- |
| `username` | `demo`  | Streamer to follow                                 |
| `max`      | `12`    | Messages kept on screen                            |
| `fade`     | `30`    | Seconds before a message fades out; `0` keeps them |
| `joins`    | off     | `1` shows viewers joining                          |
| `gifts`    | off     | `1` shows finished gifts                           |
| `follows`  | off     | `1` shows follows                                  |
| `shares`   | off     | `1` shows shares                                   |
| `subs`     | off     | `1` shows subscriptions                            |

The chat overlay marks each kind it can show: a normal message, a TikTok question (`type: "question"`), an emote, a join, a follow, a share, a subscription and a gift. Each row uses the same translucent glass surface as the goal, ranking and poll overlays, and the Colores, Cristal and Tamaño properties change that surface. Round avatars stay circular, without a square frame. Questions use an amber accent and a `?` mark. The overlay does not guess a question from punctuation in a normal chat line.

Example: `/overlays/chat.html?username=yourname&max=8&fade=0`

## Alerts: `/overlays/alerts.html`

Shows gift, follow, subscribe and share alerts one at a time, in a queue. Each trigger has its own motion and a short thank-you: a gift bursts in with sparks, a follow slides in with rising hearts, a share whooshes out with streaks, and a subscription drops in with stars. Bits crackle in and raids charge across with their own rings. The art keeps a small living motion while the alert stays on screen. Chat, goal, ranking, poll and wheel also enter and leave with their own motion. The alert sits on the same translucent glass card as the other overlays, and the Colores, Cristal and Tamaño properties change that card. The round avatar and the small status badge stay circular, without a square frame.

| Param      | Default | Meaning                                |
| ---------- | ------- | -------------------------------------- |
| `username` | auto    | Streamer to follow; see below          |
| `demo`     | off     | `1` plays the fake demo stream instead |
| `min`      | `1`     | Minimum coins for a gift alert         |
| `duration` | `5`     | Seconds each alert stays on screen     |
| `follows`  | on      | `0` turns follow alerts off            |
| `subs`     | on      | `0` turns subscribe alerts off         |
| `shares`   | on      | `0` turns share alerts off             |

Gift alerts fire once, when a streak ends, and use the final total.

With no `username` the page picks the streamer the server is actually watching
(multichat status, then the session list), retrying every 10 s, so a bare URL works as an
OBS browser source even before you go live. Demo events only play when asked for
explicitly: `?demo=1` or `?username=demo`.

The dashboard (Alertas y eventos, and the OBS Studio preview bar) has **Saltar alerta** and
**Saltar todas** buttons. They POST `/api/overlays/alerts/control` and the server broadcasts
an `overlay.control` message over `/ws/multichat` to every open alerts page: `skip` finishes
the alert on screen now, `clear` drops the whole queue. This works in OBS at the same time.

**Overlays personalizados:** si guardaste una versión propia bajo `<dataDir>/custom-overlays/alerts/`,
el servidor la sirve en lugar de `/overlays/alerts.html`. Comprueba que su `<script type="module">`
sigue conectando a la sesión real: sin `username` (o con `?username=<tu canal>`) la página elige el
canal que el servidor está viendo y solo reproduce eventos de prueba con `?demo=1` o
`?username=demo`. Si un override antiguo hardcodeaba `username=demo` o usa un `<script>` distinto al
que importa `/afklivedesk.js`, restaura el overlay original desde el dashboard (tarjeta Alertas →
**Personalizar** → restaurar) o migra el script a `import { AfkLiveDesk } from "/afklivedesk.js"` leyendo
`?username=` y `?token=` de la URL, para no disparar alertas `demo` falsas.

Example: `/overlays/alerts.html?username=yourname&min=100&duration=4`

## Goal bar: `/overlays/goal.html`

A progress bar driven by the streamer's running totals. The fill grows with a short bubble animation. For a likes goal, the bar and the falling likes and hearts use the platform colour of the latest like (`tiktok`, `youtube`, `twitch` or `kick`). A single TikTok session is treated as TikTok.

A likes goal uses TikTok's room total when the like event includes it. The bar keeps the higher of the sum of received like batches and that total, so a missed batch does not leave the bar behind the live like count. Gift goals still add the coins of each finished combo.

| Param      | Default    | Meaning                                                       |
| ---------- | ---------- | ------------------------------------------------------------- |
| `username` | `demo`     | Streamer to follow                                            |
| `metric`   | `likes`    | `likes`, `diamonds` (coins), `follows`, `shares` or `viewers` |
| `target`   | `1000`     | Goal value                                                    |
| `label`    | per metric | Custom label text                                             |

Example: `/overlays/goal.html?username=yourname&metric=diamonds&target=5000&label=Coin%20goal`

## Timer: `/overlays/timer.html`

A subathon countdown. It starts at `start` minutes and counts down in real time. Gifts, follows, subscribes and
shares add time. Each addition shows a short toast such as `+2:30 · nickname`. When the clock hits zero it shows
**Time's up!** and stops adding time.

The end time is saved in the browser, so an OBS reload keeps the remaining time. Each `id` has its own saved time.

| Param       | Default    | Meaning                                                             |
| ----------- | ---------- | ------------------------------------------------------------------- |
| `username`  | `demo`     | Streamer to follow                                                  |
| `start`     | `60`       | Starting time, in minutes                                           |
| `perCoin`   | `10`       | Seconds added per coin. A finished gift adds its total coins × this |
| `perFollow` | `30`       | Seconds added per follow                                            |
| `perSub`    | `300`      | Seconds added per subscribe                                         |
| `perShare`  | `0`        | Seconds added per share                                             |
| `max`       | none       | Cap on the remaining time, in minutes. Extra time is clamped to it  |
| `label`     | `Subathon` | Text above the clock                                                |
| `id`        | `default`  | Name for the saved time. Use another name for a second timer        |
| `reset`     | off        | `1` clears the saved time on load, so the countdown starts again    |

Gifts count once per combo, when it ends, using the combo's total. Replayed events never add time. Keep `reset=1`
only while you set up the overlay: with it on, every reload starts the countdown again.

Example: `/overlays/timer.html?username=yourname&start=120&perSub=600&max=240&label=Subathon%20hour`

## Leaderboard: `/overlays/leaderboard.html`

Top gifters and likers for the current stream. Coins come from finished gift combos, and likes come from the
like count. Rows reorder with a short animation. Each row shows the rank, avatar, name, score, unit, share of the
visible total, and a bar relative to the leader. The top three keep medal colours, and first place uses a crown.
With `metric=points`, the board shows viewer points instead, from the server, so chat and follows count too.
See [viewer points](./points.md).

Totals are saved per stream, so an OBS reload keeps them. When a new stream starts, the totals start from zero.
Gifts and likes sent while the page is closed aren't counted, because the overlay doesn't ask for replayed events.

| Param      | Default    | Meaning                                                                     |
| ---------- | ---------- | --------------------------------------------------------------------------- |
| `username` | `demo`     | Streamer to follow                                                          |
| `metric`   | `gifts`    | `gifts` (coins), `likes`, `both` (two columns), or `points` (viewer points) |
| `limit`    | `5`        | Rows per column, 1 to 10                                                    |
| `title`    | per metric | Heading. Defaults to Top gifters, Top likers, Top supporters or Top viewers |
| `id`       | `default`  | Name for the saved totals                                                   |
| `reset`    | off        | `1` clears the saved totals on load                                         |

Example: `/overlays/leaderboard.html?username=yourname&metric=both&limit=3`

## Poll: `/overlays/poll.html`

Shows the active chat poll. The canvas stays transparent; only the poll card is painted.

| Param       | Default  | Meaning                                                         |
| ----------- | -------- | --------------------------------------------------------------- |
| `width`     | `420`    | Card width in px, `280` to `960`                                |
| `scale`     | `100`    | Card size in percent, `60` to `180`                             |
| `place`     | `bottom` | `bottom` keeps the card at the lower edge; `center` centers it  |
| `accent`    | appearance | Bar color as `#rrggbb`. Leave it empty to use the overlay accent |
| `hideAfter` | `15`     | Seconds the result stays after closing. `0` keeps it on screen  |

Example: `/overlays/poll.html?width=560&scale=120&place=center`

## Spin the wheel: `/overlays/wheel.html`

The canvas stays transparent and the wheel sits in the center of the 1920×1080 frame. It spins when the
server reports a `wheel.spin`, then shows the winner. Segment lists, gifts and chat commands are configured
in the dashboard, not in the overlay URL.

| Param   | Default  | Meaning                                              |
| ------- | -------- | ---------------------------------------------------- |
| `size`  | `360`    | Wheel diameter in px, `200` to `560`                 |
| `turns` | `4`      | Full rotations before landing, `1` to `9`            |
| `hold`  | `5`      | Seconds the winner banner stays. `0` keeps it        |
| `label` | `Ruleta` | Caption above the wheel. Empty hides the caption     |

Example: `/overlays/wheel.html?size=420&turns=5&hold=6&label=Premio`

## Redes sociales: `/overlays/social.html`

Shows one configured social network, then hides it until the next interval. The entrance scales and settles onto the glass card. The exit flashes, expands and fades. TikTok, Instagram, Kick, YouTube, Twitch and Discord can each set a handle and a title in the overlay options. An empty TikTok, Twitch, Kick or YouTube handle falls back to the account saved in the app. Empty networks are skipped. `demo=1` shows a sample cycle when nothing is configured. Colores, Cristal and Tamaño change this card the same way they change the other overlays.

| Param | Default | Meaning |
| ----------- | ------- | ----------------------------------------------------------------------- |
| `interval` | `30` | Seconds between appearances, `3` to `600` |
| `hold` | `6` | Seconds each network stays on screen, `2` to `30` |
| `tiktok`, `instagram`, `kick`, `youtube`, `twitch`, `discord` | empty | Handle shown for that network |
| `tiktokTitle`, `instagramTitle`, `kickTitle`, `youtubeTitle`, `twitchTitle`, `discordTitle` | network name | Title above the handle |
| `position` | `bottom-left` | One of the nine screen quadrants: `top-left`, `top-center`, `top-right`, `middle-left`, `center`, `middle-right`, `bottom-left`, `bottom-center`, `bottom-right`. The Tamaño panel shows this 3×3 picker for Redes sociales |
| `layout` | auto | `vertical` or `portrait` uses the 1080×1920 TikTok safe area (`--safe-bottom` 148 px). `horizontal` or `landscape` keeps 1920×1080. Without this parameter the canvas orientation decides |
| `demo` | off | `1` shows sample networks when none are configured |

The interval is saved with the other overlay options in this browser and written into the overlay URL when it differs from the default. A save that stored the interval in minutes is converted back to seconds.

Example: `/overlays/social.html?interval=45&hold=8&position=top-right&layout=vertical&instagram=afklivedesk&instagramTitle=Sígueme&discord=afk-livedesk`

## Actions player: `/overlays/actions.html`

Plays the actions you set up on the Alertas y eventos page (`/multichat.html#alertas`): sounds, images, GIFs and
videos, text-to-speech, and OBS scene
switches. Each action runs its steps together. Actions play one at a time, in the order they fired. See
[actions.md](./actions.md) for setting up actions.

The player depends on how you run afklivedesk:

- **Desktop app:** the app plays sounds and speech itself, through the computer's audio. The link on the Actions
  page leaves them out (`sounds=0&speech=0`), so the player in OBS shows pictures, GIFs, videos and scene switches
  only. Sounds and speech don't need anything set up in OBS.
- **Command-line server (`npx afklivedesk`):** there's no app to play them, so the player in OBS plays everything.
  Tick **Control audio via OBS** for its sounds and speech.

| Param      | Default | Meaning                                                 |
| ---------- | ------- | ------------------------------------------------------- |
| `username` | none    | Streamer whose actions to play (required)               |
| `sounds`   | on      | `0` turns sound steps off                               |
| `visuals`  | on      | `0` turns image, GIF and video steps off                |
| `speech`   | on      | `0` turns text-to-speech off                            |
| `obs`      | on      | `0` turns scene switches off                            |
| `volume`   | `1`     | Master volume, 0 to 1                                   |
| `queue`    | `20`    | Most actions waiting to play. Extra ones are dropped.   |
| `gap`      | `300`   | Milliseconds between actions                            |
| `debug`    | off     | `1` shows a status line (connection, queue, last error) |

Example: `/overlays/actions.html?username=yourname&speech=0&volume=0.8`

In the desktop app, the Actions player's URL on the OBS Studio page is the same URL with `&sounds=0&speech=0`
added. Tick **OBS plays sounds and speech too** there if you want OBS to play them instead, and turn off app sound in
the app's sidebar so they don't play twice.

OBS setup tips:

- Set the Browser Source size to 1920×1080. Media appears in the middle of the frame.
- Command-line server only: tick **Control audio via OBS** so sounds and speech go through OBS's mixer, where you
  can adjust their levels. Skip this with the desktop app, which plays them itself.
- For scene switches, set **Page permissions** to **Advanced access to OBS**. Without it, the player skips scene
  steps and logs a warning.
- Command-line server only: if speech is silent in OBS, open the player in a normal browser tab with
  `&visuals=0&obs=0` and capture that audio instead.

In a normal browser tab, the browser may block sound until you click the page. A **Click to enable sound** button
appears when that happens. OBS doesn't need it.

## Floating HUD: `/overlays/hud.html`

A small, transparent, always-on-top window that shows the viewer count per platform and the live feed while you
multitask. It only runs in the desktop app: the app opens it as the `hud-overlay` window, and the tray menu can
show or hide it.

The overlay keeps the chat feed as the dominant area. The header lists platforms that are connected right now
and their viewer counts, plus one combined likes total. Like counts are not repeated on each platform chip.
Viewer and like numbers update in place, so a gift, follow or share does not rebuild the header. A session row
shows gifts, follows, shares, subscriptions and the top gifter. The micro-strip keeps the latest gift, follow,
subscription and share, and a new event only animates the chip that just arrived. Repeating gifts from the same
person update the existing feed row. If you scroll up to read, a button returns to the latest message and counts
what arrived meanwhile. The header only lists platforms whose hub status is connected (from the status the
server pushes on the same websocket, with one HTTP request as fallback on connect); viewer counts of
disconnected platforms never show, and the total is the sum of the connected ones only. When nothing is
connected, the header shows a neutral idle state instead of a list of platforms at zero.

You configure it from the dashboard, in the sidebar section **HUD Flotante** (categoría **Escena**, después de **OBS Studio**). The panel keeps the everyday controls on one screen: activation, corner placement, size, opacity and visible content. Advanced HTML, CSS and JavaScript stay folded until you open them.

- **Switches:** activate the floating HUD, show it automatically when the main window is minimized, keep it always
  on top, and turn on click-through mode (the window stops catching the mouse, so you can click the apps behind it).
- **Position and size:** pick a corner (top left, top right, bottom left, bottom right) or type the `X`, `Y`, `Width`
  and `Height` values, and set the background opacity (the Smoked Water Glass look).
- **Content filters:** choose what the HUD shows: platforms that are live, viewer counts, like totals,
  chat messages, gifts, follows, subscriptions, shares and special events. Likes come from TikTok today.
  If another connected network starts sending likes, those likes join the same total. Like bursts
  update that one header total and stay out of the chat feed.
- **Optional extras, off by default:** **Solo contadores** hides the chat feed and keeps the counters.
  **Ocultar una red** removes one network chip; the combined likes total stays. **Fijar el último regalo**
  keeps that gift on the strip after the other events expire. **Mostrar el objetivo** shows the live
  goal from the overlay options. An older `hud-config.json` without these fields keeps the previous HUD.
- **Custom HTML, CSS and JavaScript:** three editors for the HUD's structure, styles and logic. The custom HTML is
  injected into the HUD, the custom CSS is added as a stylesheet, and the custom JavaScript runs isolated, so a
  mistake can't break the live connection or the viewer counters. The code can use `window.hudApi` (`config`,
  `viewers`, `feed` and `onEvent(handler)`). **Restaurar plantilla base** puts the starter template back in the
  three editors.

The action buttons at the top of the section keep the window healthy:

- **Actualizar configuración** saves the configuration to disk (`hud-config.json`, in the app's config folder) and
  applies it to the open HUD right away.
- **Refrescar HUD** reloads the HUD's webview, keeping its position and size.
- **Reiniciar HUD** closes the window and opens a fresh one, which recovers a suspended or clipped overlay.
- **Restaurar predeterminados** resets every option to its default.

## Dashboard: `/`

The first time you open the dashboard, it asks for your TikTok username. afklivedesk saves it in this browser, so
later visits go straight to the dashboard. You don't need to be live for this: afklivedesk waits and connects when
you go live. To switch to another username, use **Configuración** in the sidebar.

The dashboard is a live view of your room: your status and totals at the top, your chat with filters (followers,
friends, minimum follower count, hidden words), highlighted gifts and subscriptions, a gifts column with your top
gifters, and an optional video preview. Likes, joins and other events stay out of it. See
[desktop.md](./desktop.md#dashboard) for the details. The overlay URLs and their options are on the
[OBS Studio page](#obs-studio-page).

**Send test event** sends a fake event to every overlay connected to your username. It's enabled once connected.

Two cases don't save anything. `?username=` in the URL connects for that visit only. `demo` (typed in the form,
or from "Try the demo") shows fake events and is never saved. If the server runs with `--token`, open the
dashboard with `?token=`. The sidebar carries it to the OBS Studio page, and the overlay URLs include it.

## Write your own overlay

Save an HTML file somewhere the server can serve it, then import the client. Its options default from the page
URL, so `?username=` and `?token=` work without any code:

```html
<script type="module">
  import { AfkLiveDesk } from "/afklivedesk.js";

  const live = new AfkLiveDesk(); // reads ?username= and ?token= from the page URL

  live.on("chat", (e, meta) => {
    console.log(`${e.user.nickname}: ${e.comment}`);
  });

  live.on("gift", (e) => {
    if (e.streaking) return; // wait for the combo to finish
    console.log(`${e.user.nickname} sent ${e.repeatCount}× ${e.giftName}`);
  });

  live.on("status", (s) => console.log(s.state, s.stats.viewers));
  live.on("error", (err) => console.warn(err.message));
</script>
```

The options and handlers are in [library.md](./library.md), under Client. In short:

- `username`, `token`, `server` (WebSocket URL, default: this page's host), `events` (for example
  `['chat', 'gift']`, or `[]` for status only), `replay` (replay recent events on connect, which suits chat
  boxes), `reconnect` (`false` turns off automatic reconnection).
- Listen for an event type, `*` for every event, or `status`, `hello`, `error`, `open` or `close`. Each `on()`
  call returns a function that removes the handler.

Escape or avoid HTML for anything from the event payload. Use `textContent`, or build nodes with
`document.createElement`. Only use `http:` or `https:` URLs for `img.src`. The dashboard's `safeUrl` helper
shows one way to do this.

The event shapes are in [library.md](./library.md#events).
