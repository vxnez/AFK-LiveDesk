# Example overlays

The AFK Live Desk dashboard and OBS overlays built on the `/afklivedesk.js` client. They are plain HTML
files with no build step, so you can copy one and start editing.

Run the server from the repo root with `bun run dev` (reloads while you work) or `bun run start`. Both serve
this folder at http://127.0.0.1:8080/. Build the client first with `bun run build` if `/afklivedesk.js` is missing.

- `multichat.html`: the dashboard. the server also serves it at `/`
- `app/audio-player.html`: the internal player for rule sounds, speech and the soundboard
- `overlays/chat.html`, `overlays/alerts.html`, `overlays/goal.html`, `overlays/leaderboard.html`: the OBS overlays
- `overlays/overlays-theme.css` and `overlays/overlays-fx.js`: shared glass theme, deterministic slate user colours, goal progress tones, genuine TikTok gift artwork (official CDN images with official fallbacks) and capped particle effects used by the four overlays above and the leaderboard
- `overlays/scene.html`: chat, alerts, goal and leaderboard in one source, each with its own settings
- `overlays/overlays-designs.css`: inspector designs for the timer and HUD
- `overlays/timer.html`: a subathon countdown that gifts, follows, subs and shares add time to, saved across reloads
- `overlays/leaderboard.html`: top gifters and likers for the current stream, saved across reloads. `metric=points` shows viewer points from the server

The URL parameters, the OBS setup, and how to write your own overlay are in
[docs/user/overlays.md](../../docs/user/overlays.md). The client API is in
[docs/user/library.md](../../docs/user/library.md).
