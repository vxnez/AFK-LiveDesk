# afklivedesk

Servidor de eventos y conector de TikTok LIVE de AFK Live Desk. Convierte el WebSocket de TikTok LIVE en eventos
JSON tipados y reúne el chat de Twitch, Kick y YouTube, reglas, puntos y voz. El conector no usa servicios de
firma, inicio de sesión ni navegador sin interfaz.

## Uso

```sh
bun install
bun run start   # panel en http://127.0.0.1:8080/
```

Usa el usuario `demo` para recibir eventos ficticios.

## Importaciones

| Importación | Contenido |
| --- | --- |
| `afklivedesk` | `Server.layer`, `SessionManager`, `Session` |
| `afklivedesk/node`, `afklivedesk/bun` | Servidor sobre cada entorno |
| `afklivedesk/core` | Conector de TikTok |
| `afklivedesk/client` | Cliente `AfkLiveDesk` |
| `afklivedesk/contracts` | Esquemas |
| `afklivedesk/testing` | Dobles de prueba |
| `afklivedesk/afklivedesk.js` | Cliente para navegador |

## Documentación

- [README](https://github.com/vxnez/AFK-LiveDesk#readme)
- [Servidor](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/user/server.md)
- [Biblioteca de código](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/user/library.md)
- [Overlays](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/user/overlays.md)
- [Protocolo](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/PROTOCOL.md)

Licencia MIT.
