# Example overlays

The AFK Live Desk dashboard and OBS overlays built on the `/afklivedesk.js` client. They are plain HTML
files with no build step, so you can copy one and start editing.

Run the server from the repo root with `bun run dev` (reloads while you work) or `bun run start`. Both serve
this folder at http://127.0.0.1:8080/. Build the client first with `bun run build` if `/afklivedesk.js` is missing.

- `index.html`: the dashboard, at `/`. It's the live view of your room: chat with filters, gifts, subscriptions, an optional video preview, and per-view silencing
- `overlays/chat.html`, `overlays/alerts.html`, `overlays/goal.html`, `overlays/leaderboard.html`, `overlays/poll.html`, `overlays/wheel.html`, `overlays/social.html`: the OBS overlays
- `overlays/overlays-theme.css` and `overlays/overlays-fx.js`: shared glass theme, deterministic slate user colours, goal progress tones, genuine TikTok gift artwork (official CDN images with official fallbacks) and capped particle effects used by the four overlays above and the leaderboard
- `overlays/timer.html`: a subathon countdown that gifts, follows, subs and shares add time to, saved across reloads
- `overlays/leaderboard.html`: top gifters and likers for the current stream, saved across reloads. `metric=points` shows viewer points from the server
- `overlays/wheel.html`: the prize/punishment wheel fed by `/api/wheel` and `wheel.spin` events; the server picks the winner so every copy lands in sync. Transparent canvas, wheel centered
- `overlays/poll.html`: live chat polls from `/api/poll` and `poll.update` events, with animated bars, vote counts and a countdown. Transparent canvas; `width`, `scale` and `place=center` control size and presentation
- `media.html`: the Media Library, at `/media.html`. Record a sound, upload images, videos and sounds, and rename or delete them. It shows which actions use each file
- `viewers.html`: a legacy redirect, at `/viewers.html`. It opens the dashboard on Inicio and keeps the query string

The URL parameters, the OBS setup, and how to write your own overlay are in
[docs/user/overlays.md](../../docs/user/overlays.md). The client API is in
[docs/user/library.md](../../docs/user/library.md).
