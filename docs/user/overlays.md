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

The **OBS Studio** page of the dashboard has an inspector beside the preview. Pick Chat, Alerts, Goal, Ranking, Timer, HUD or Escena completa, and its **Contenido** and **Estilo** tabs edit only that overlay. The live preview stays visible while you edit.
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
any stream background.

Glass is intentionally controlled: only level-1 surfaces use a single `backdrop-filter`, while nested controls avoid
stacked filters so OBS and WebView2 stay fluid. Appearance edits continue to be pushed into the running document
without reloading the iframe or changing its URL, and the canonical OBS URL contract stays fixed. Large static
overlay assets (`.html`, `.css`, `.js` of 1 KiB or more) use `ETag`/`Last-Modified`, conditional `304` responses and
`br`/`gzip` negotiation without changing their URLs.

| Param               | Default   | Meaning                                                      |
| ------------------- | --------- | ------------------------------------------------------------ |
| `ov_opacity`        | `1`       | Global canvas opacity, `0` to `1`                            |
| `ov_translucent`    | `0.86`    | Card/panel surface opacity (glass alpha), `0` to `1`         |
| `ov_transparent`    | `1`       | `1` = transparent canvas for OBS Browser Sources             |
| `ov_blur`           | `20`      | Glass backdrop blur in `px`, `0` to `100`                    |
| `ov_radius`         | `16`      | Corner radius in `px`, `0` to `50`                           |
| `ov_border_opacity` | `0.14`    | Visibility of the border on glass surfaces, `0` to `1`       |
| `ov_shadow`         | `0.12`    | Shadow strength/depth, `0` to `1`                            |
| `ov_density`        | `1`       | Layout density multiplier, `0.5` (compact) to `2` (spacious) |
| `ov_font_scale`     | `1`       | Global text size multiplier, `0.75` to `1.5`                 |
| `ov_accent`         | `#334155` | Accent colour, six-digit hex `#rrggbb` (no gradients)        |

Example: `/overlays/chat.html?username=yourname&max=8&ov_opacity=0.9&ov_accent=%2322c55e`

**Controls:** the **Estilo** tab groups the settings in compact sections:

- **Diseño:** four designs made for each overlay. **Volver al clásico** restores the original look.
  A section below it holds the options of that overlay.

  | Overlay | Designs | Own options |
  | ------- | ------- | ----------- |
  | Chat | Sólido, Contorno, Burbuja, Franja | Stacking direction |
  | Alertas | Cartel, Cinta, Píldora, Franja | Width, image side, time indicator, effects, uppercase |
  | Objetivo | Bloques, Anillo, Línea, Limpio | Width, bar shape and placement, particles, uppercase |
  | Ranking | Podio, Tarjetas, Tabla, Limpio | Width, avatar shape, leader highlight, uppercase |
  | Temporizador | Digital, Cinta, Píldora, Limpio | Uppercase, blinking warning |
  | HUD | Lista, Franja, Burbuja, Tarjetas | One-line messages, faded edge |

- **Texto:** typeface, weight, size and legibility (none, shadow or outline).
- **Color y forma:** background, text, accent and border colors, background opacity and corners.
- **Posición:** a 3x3 grid, the entrance animation and, for chat, the stacking direction.
- **Avanzado:** global opacity, spacing, exact radius, border opacity, shadow, blur, maximum size,
  secondary text and canvas transparency.

A changed control shows a button that resets it, and **Restablecer estilo** restores every default. The
preview is the single live preview: its tabs switch one iframe that receives every test event, the
continuous test and all live updates.

**Presets:** the bar above the **Estilo** tab shows the active preset. When you change something it is
marked as modified, and you can save or discard the changes. Choosing a preset applies it to the selected
overlay. The menu of each preset offers **Aplicar a todos los overlays**, rename, duplicate, export and
delete (with undo). **Clásico**, **Sin fondo**, **Papel** and **Noche** are included, plus **Arcade** outside chat, each
paired with a design of the selected overlay. A preset saved from one overlay stores an adapted version
for the others. The timer and HUD keep their original look until you style them. Presets hold style
only, so applying one keeps the content options. They are stored in the server settings
(`obs.appearancePresets`), so they follow you across browsers/devices. **Importar…** accepts exported
presets and the older appearance files (`type: "appearance"`).

**Live content:** options in the **Contenido** tab are saved on the server and reach open overlays at
once, without a new URL. Only the options you edit are saved; the rest keep coming from the URL. A saved
option wins over the same parameter in the URL. Add `live=0` to a URL to ignore saved content for that
source. `username`, `token`, `multichat`, `id`, `reset`, `demo` and `layout` always come from the URL.
Changing `metric` reloads the overlay. **Restablecer contenido** clears the saved options.

## OBS Studio page

Open **OBS Studio** in the sidebar (`/multichat.html#obs`). The live preview stays on screen while you edit the
selected overlay (the overlay at its real size, scaled down):

- **Copy URL** copies the OBS URL for that overlay. **Open in browser** opens the same URL.
- **Customize** on a URL card selects that overlay. Options edited in **Contenido** apply live. The URL carries
  `username`, `token`, the options that identify the source and any older options you have not edited since.
- **Send test event** sends a fake chat message, gift, follow, share, subscribe or like to your
  username, so you can see the preview react without going live.

Content options are saved on the server. Options that stay in the URL are remembered in this browser. The previews are always silent.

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
| `platforms` | all    | Comma-separated list of `tiktok`, `twitch`, `kick`, `youtube` |
| `avatar`   | on      | `0` hides avatars                                  |
| `badges`   | on      | `0` hides badges                                   |
| `platformIcon` | on  | `0` hides platform icons                           |
| `time`     | off     | `1` shows the time of each message                 |
| `hideCommands` | off | `1` hides messages that start with `!`             |

The chat overlay marks each kind it can show: a normal message, a TikTok question (`type: "question"`), an emote, a join, a follow, a share, a subscription and a gift. Each row uses the same translucent glass surface as the goal and ranking overlays, and the **Estilo** tab changes that surface. Round avatars stay circular, without a square frame. Questions use an amber accent and a `?` mark. The overlay does not guess a question from punctuation in a normal chat line.

Example: `/overlays/chat.html?username=yourname&max=8&fade=0`

## Alerts: `/overlays/alerts.html`

Shows gift, follow, subscribe and share alerts one at a time, in a queue. Each trigger has its own motion and a short thank-you: a gift bursts in with sparks, a follow slides in with rising hearts, a share whooshes out with streaks, and a subscription drops in with stars. Bits crackle in and raids charge across with their own rings. The art keeps a small living motion while the alert stays on screen. Chat, goal and ranking also enter and leave with their own motion. The alert sits on the same translucent glass card as the other overlays, and the **Estilo** tab changes that card. The round avatar and the small status badge stay circular, without a square frame.

| Param      | Default | Meaning                                |
| ---------- | ------- | -------------------------------------- |
| `username` | auto    | Streamer to follow; see below          |
| `demo`     | off     | `1` plays the fake demo stream instead |
| `min`      | `1`     | Minimum coins for a gift alert         |
| `duration` | `5`     | Seconds each alert stays on screen     |
| `follows`  | on      | `0` turns follow alerts off            |
| `subs`     | on      | `0` turns subscribe alerts off         |
| `shares`   | on      | `0` turns share alerts off             |
| `giftImage` | on     | `0` hides the gift image               |
| `gifts`    | on      | `0` turns gift alerts off |
| `specials` | on      | `0` turns bits and raid alerts off |
| `kicker`, `detail`, `thanks` | on | `0` hides the kind label, the detail or the thank-you |
| `textGift`, `textFollow`, `textSub`, `textShare` | per kind | Custom text with `{usuario}` and `{regalo}` |

Gift alerts fire once, when a streak ends, and use the final total.

With no `username` the page picks the streamer the server is actually watching
(multichat status, then the session list), retrying every 10 s, so a bare URL works as an
OBS browser source even before you go live. Demo events only play when asked for
explicitly: `?demo=1` or `?username=demo`.

The dashboard (Alertas y eventos, and the OBS Studio preview bar) has **Saltar alerta** and
**Saltar todas** buttons. They POST `/api/overlays/alerts/control` and the server broadcasts
an `overlay.control` message over `/ws/multichat` to every open alerts page: `skip` finishes
the alert on screen now, `clear` drops the whole queue. This works in OBS at the same time.

Example: `/overlays/alerts.html?username=yourname&min=100&duration=4`

## Goal bar: `/overlays/goal.html`

A progress bar driven by the streamer's running totals. The fill grows with a short bubble animation. For a likes goal, the bar and the falling likes and hearts use the platform colour of the latest like (`tiktok`, `youtube`, `twitch` or `kick`). A single TikTok session is treated as TikTok.

| Param      | Default    | Meaning                                                                                                                              |
| ---------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `username` | `demo`     | Streamer to follow                                                                                                                   |
| `metric`   | `likes`    | `likes`, `diamonds` (coins), `follows`, `shares` or `viewers`                                                                        |
| `target`   | `1000`     | Goal value                                                                                                                           |
| `label`    | per metric | Custom label text. Defaults: `Meta de likes`, `Meta de monedas`, `Meta de seguidores`, `Meta de compartidos`, `Meta de espectadores` |
| `readout`  | `both`     | `both`, `count` or `percent` |
| `barSize`  | `16`       | Bar thickness in px |
| `doneText` | none       | Label shown once the goal is reached |
| `countMode` | `both`    | `both` (40 / 100), `current` (40) or `left` (Faltan 60) |
| `icon`     | on         | `0` hides the icon |
| `hideDone` | off        | `1` hides the bar a few seconds after the goal is reached |

Example: `/overlays/goal.html?username=yourname&metric=diamonds&target=5000&label=Meta%20de%20monedas`

## Timer: `/overlays/timer.html`

A subathon countdown. It starts at `start` minutes and counts down in real time. Gifts, follows, subscribes and
shares add time. Each addition shows a short toast such as `+2:30 · nickname`. When the clock hits zero it shows
**¡Se acabó el tiempo!** and stops adding time.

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
| `multichat` | off        | `1` counts events from every platform in the unified feed |
| `format`    | `full`     | `full` (hh:mm:ss), `auto` (no hours under one hour) or `minutes` |
| `showLabel` | on         | `0` hides the label |
| `toasts`, `toastName` | on | `0` hides the toasts, or only the name in them |
| `warn`      | off        | Minutes left when the clock turns to the warning color |
| `doneText`  | `¡Se acabó el tiempo!` | Text shown when time runs out |

In OBS Studio, **Reiniciar temporizador** restarts every open copy. Changing the starting time there
also restarts the countdown.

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
| `title`    | per metric | Heading. Defaults to Más monedas, Más likes, Más apoyo or Más puntos        |
| `id`       | `default`  | Name for the saved totals                                                   |
| `reset`    | off        | `1` clears the saved totals on load                                         |
| `avatar`   | on         | `0` hides avatars |
| `medals`   | off        | `1` shows medals for the top three |
| `score`    | on         | `0` hides scores |
| `header`, `share`, `unit`, `meter` | on | `0` hides the heading, share, unit or bar |
| `minScore` | `0`        | Lowest score that appears |
| `emptyText` | per metric | Text shown while the board is empty |
| `hideEmpty` | off       | `1` hides the board while it is empty |

Example: `/overlays/leaderboard.html?username=yourname&metric=both&limit=3`

## Floating HUD: `/overlays/hud.html`

**Diseño del HUD** on the HUD page opens its inspector in OBS Studio. There you can hide sections
(`viewers`, `session`, `strip`), hide parts of each message (`avatar`, `platform`, `badge`, `time`) and
set a `title`.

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

You configure it from the dashboard, in the sidebar section **HUD Flotante** (grupo **En directo**, después de **Multichat**). The panel keeps the everyday controls on one screen: activation, corner placement, size, opacity and visible content. Advanced HTML, CSS and JavaScript stay folded until you open them.

- **Switches:** activate the floating HUD, show it automatically when the main window is minimized, keep it always
  on top, and turn on click-through mode (the window stops catching the mouse, so you can click the apps behind it).
- **Position and size:** pick a corner (top left, top right, bottom left, bottom right) or type the `X`, `Y`, `Width`
  and `Height` values, and set the background opacity (the Smoked Water Glass look).
- **Content filters:** choose what the HUD shows: platforms that are live, viewer counts, like totals,
  chat messages, gifts, follows, subscriptions, shares and special events. Likes come from TikTok today.
  If another connected network starts sending likes, those likes join the same total. Like bursts
  update that one header total and stay out of the chat feed.
- **Chat filter in the HUD:** the selector in the floating window's header switches the chat feed between
  **Todo el chat**, **Seguidores**, **Suscriptores**, **Moderadores**, **Gifters** and **Ocultar chat**.
  The choice is saved locally in the HUD. Other signals (gifts, follows, alerts and counters) keep showing when
  chat is hidden. When TikTok does not report whether a viewer follows, the followers filter keeps those comments
  visible and labels the option **Seguidores (sin dato)** instead of silently dropping them.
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

## Escena completa: `/overlays/scene.html`

Combines chat, alerts, goal and leaderboard in one Browser Source. Each part is the real overlay page,
so it keeps the content and style you set for it, and later edits apply live. Use a 1920×1080 or
1080×1920 source.

| Param | Default | Meaning |
| ----- | ------- | ------- |
| `username`, `token`, `multichat`, `layout`, `live` | | Passed on to every part |
| `showChat`, `showAlerts`, `showGoal`, `showBoard` | on | `0` leaves that part out |
| `chatQuery`, `alertsQuery`, `goalQuery`, `boardQuery` | none | Extra URL-encoded query for one part |

**Estilo** offers four arrangements (Esquinas, Espejo, Columna, Inferior), a scale and an outer margin.
A part with a fixed position in its own style stays there. The scene has its own presets.

Example: `/overlays/scene.html?multichat=1`

## Dashboard: `/`

`/` opens the dashboard. Connect your accounts in **Configuración**. afklivedesk waits and connects when you go
live. See [desktop.md](./desktop.md#dashboard) for the details. The overlay URLs and their options are on the
[OBS Studio page](#obs-studio-page), where you can also send test events.

If the server runs with `--token`, open the dashboard with `?token=`. The overlay URLs include it.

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
