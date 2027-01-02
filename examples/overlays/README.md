# Panel y overlays

Páginas HTML, CSS y JavaScript sin compilación. `bun run dev` o `bun run start` las sirven en
http://127.0.0.1:8080/.

## Panel

- `multichat.html`: el panel, servido también en `/`.
- `app/multichat.js`, `app/shell.js`, `app/redesign.js`: lógica y estructura del panel.
- `app/moderation.js`, `app/moderation.css`: ajustes de moderación.
- `app/inspector.js`, `app/inspector.css`: editor de overlays.
- `app/library.js`, `app/media.js`, `app/record.js`: biblioteca y grabación.
- `app/icons.js`, `app/update-notice.js`: iconos y aviso de actualización.
- `app/app.css`, `app/multichat.css`, `app/redesign.css`: temas y estilos.
- `app/audio-player.html`: reproductor de sonidos, voz y soundboard.

## Overlays

- `overlays/chat.html`, `alerts.html`, `goal.html`, `leaderboard.html`, `timer.html` y `hud.html`.
- `overlays/scene.html`: chat, alertas, objetivo y ranking en una sola fuente.
- `overlays/overlays-fx.js`: sincronización de estilo y contenido, y efectos.
- `overlays/overlays-theme.css`, `overlays-designs.css`, `overlays-fonts.css`: tema, diseños y tipografías.

`vendor/` contiene las tipografías (OFL) y la licencia de los iconos Lucide (ISC).

Consulta la [guía de overlays](../../docs/user/overlays.md) y la
[API del cliente](../../docs/user/library.md).
