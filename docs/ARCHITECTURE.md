# Arquitectura

AFK Live Desk combina una aplicación de escritorio Tauri, un servidor local escrito en TypeScript con Effect 4 y
un conjunto de páginas web sin compilación que forman el panel y los overlays.

## Componentes

| Ruta | Función | Depende de |
| --- | --- | --- |
| `packages/contracts` | Esquemas de eventos, protocolo, multichat, reglas, puntos y voz | `effect` |
| `packages/core` | Conector de TikTok LIVE: `LiveConnection`, `TikTokWeb`, decodificadores y demo | contracts |
| `packages/client` | Cliente para navegador y Node, sin dependencias | contracts (solo tipos) |
| `packages/server` | Sesiones, HTTP/WebSocket, multichat, reglas, puntos, voz, OBS y actualizaciones | core, contracts, client |
| `apps/tauri-desktop` | Ventana, bandeja, HUD, audio nativo, atajos globales, RTMP y actualizador | server |
| `crates/afklivedesk-native` | Motor opcional en Rust para Piper y ZIP | |
| `examples/overlays` | Panel (`multichat.html`, `app/`) y overlays (`overlays/`) | client |

`packages/server` empaqueta los otros tres paquetes como subrutas de `afklivedesk`.

## Flujo de datos

```text
TikTok LIVE ──► core/LiveConnection ──► Session ──► /ws ──► overlays por sesión
                                           │
                                           ├─► PointsStore, RuleEngine
                                           ▼
Twitch (EventSub) ─┐
Kick (Pusher)     ─┼─► MultichatService ──► MultichatHub ──► /ws/multichat ──► panel, HUD, overlays
YouTube (InnerTube)┘          │
                              └─► reglas unificadas ──► TtsQueue, ObsClient, contadores, webhooks
```

## Conector de TikTok (`packages/core`)

1. **Sala.** `GET https://www.tiktok.com/api-live/user/room/?uniqueId=…` devuelve el ID de sala y si hay directo.
   Una respuesta vacía o un 429 produce `TikTokRequestError` con `rateLimited: true`.
2. **Cookie.** `GET https://www.tiktok.com/` entrega una cookie anónima `ttwid`, que se guarda en caché y se
   renueva una vez si el socket no abre.
3. **WebSocket.** Conecta a `wss://webcast-ws.tiktok.com/webcast/im/ws_proxy/ws_reuse_supplement/`, con
   `webcast-ws.us.tiktok.com` como respaldo. Envía `im_enter_room`, un latido cada 10 s y confirmaciones. Tras 60 s
   sin datos se considera caído.
4. **Decodificación.** Un decodificador propio en [`proto`](../packages/core/src/proto) lee solo los campos
   necesarios de las tramas protobuf comprimidas. Se ignoran los métodos desconocidos y se descartan los `msgId`
   repetidos entre los últimos 5000.

El conector omite la petición firmada `im/fetch`, por lo que no necesita servicios de firma, inicio de sesión ni
navegador. A cambio no hay cursor de reanudación y pueden perderse eventos durante una reconexión.

`LiveConnection.connect` emite `Connected`, `Event`, `Raw` (con `includeRaw`) y `Disconnected`
(`network`, `streamEnd` u `offline`).

- Antes de la primera conexión, cualquier fallo termina el stream.
- Después, reintenta con espera exponencial de 1 s a 30 s (±20 %), hasta 10 intentos, buscando la sala cada vez.
  Solo `UserNotFound` y `ReconnectFailed` lo terminan con error.

| Error | Significado |
| --- | --- |
| `UserNotFound` | La cuenta no existe o está oculta |
| `UserOffline` | La cuenta no está en directo |
| `TikTokRequestError` | Fallo HTTP, respuesta inesperada o límite de peticiones |
| `SocketOpenFailed` | Ningún host aceptó la conexión |
| `ReconnectFailed` | Se agotaron los reintentos |

## Sesiones

`Session` sigue a un canal. Si está desconectado pasa a `waiting` y reintenta cada 30 s. `UserNotFound` la detiene
en `error`; otros fallos se reintentan. El usuario `demo` usa `demoEvents`. Las estadísticas se reinician con cada
sala nueva y se publican como máximo una vez por segundo.

Guarda los últimos 50 eventos (sin likes ni espectadores) y reparte por un PubSub deslizante de 512 mensajes por
suscriptor. Cada publicación recibe un número de secuencia interno para no duplicar eventos entre el historial y la
cola en vivo.

`SessionManager` mantiene una sesión por canal en un `RcMap`. `acquire` la retiene mientras dura una suscripción y
`watch` hasta `unwatch`. Sin referencias, se cierra a los 60 s.

## Multichat (`server/multichat`)

- `MultichatService` coordina conectores, ajustes, reglas unificadas, simulación y OBS.
- `normalizeTikTok.ts`, `twitch/`, `connectors/KickConnector.ts` y `connectors/YouTubeConnector.ts` producen
  `UnifiedEvent`.
- `MultichatHub` guarda el historial en memoria, elimina duplicados y difunde por `/ws/multichat`.
- `giftLocalization.ts` traduce nombres de regalos antes de evaluar reglas.
- `store.ts` persiste ajustes y reglas en `<dataDir>/multichat/`.
- `secrets.ts` define `SecretStorage`. La implementación por defecto es en memoria.
- `soundboard.ts`, `backup.ts` y `updates.ts` cubren el soundboard, los respaldos y las actualizaciones.

## Moderación (`server/moderation`)

`server.ts` crea un único `Moderator` y lo comparte con las sesiones, el motor de reglas y el multichat. Cada
evento pasa por él antes de llegar al historial, los sockets, las reglas y la voz. `emoji.ts` reconoce y
clasifica emojis sobre el texto original, `normalize.ts` genera las representaciones (NFC, NFKC, texto de
análisis, esqueleto de confusables, texto visible y texto hablado) y `engine.ts` evalúa todas. `phrases.ts` y `compounds.ts` reconocen frases sexuales, conjugaciones y compuestos,
con o sin espacios. Si algo falla,
el contenido se bloquea. Los ajustes viven en `<dataDir>/multichat/moderation.json`; el registro, en memoria.

## Reglas, puntos, medios y voz

- Las reglas unificadas (`/api/multichat/rules`) son las que edita el panel. `RulesStore` y `RuleEngine`
  (`/api/rules`, `<dataDir>/rules.json`) conservan las reglas clásicas de sesión. Ambos almacenes usan un número de
  revisión para evitar sobrescrituras y apartan los archivos ilegibles.
- `evaluate.ts` es lógica pura. Los webhooks salen del servidor, con un máximo de 4 simultáneos, 5 s de espera y
  sin reintentos. Las acciones nunca se repiten desde el historial.
- `PointsStore` guarda `<dataDir>/points/<canal>.json`, agrupa escrituras cada 5 s y registra cada evento antes de
  evaluar las reglas.
- `MediaStore` guarda archivos en `<dataDir>/media/` con un `index.json`. `/media/:file` solo sirve nombres
  indexados.
- `SoundSearch` y `WebMediaSearch` consultan MyInstants, Openverse y Wikimedia Commons desde el servidor.
- `tts/` contiene la cola con filtros (`TtsQueue`), el filtro de idioma y Piper (`PiperTts`).

## HTTP y composición

`http.ts` usa `HttpRouter`. Las rutas protegidas comprueban Host, Origin y autorización. `/api/health`, los
archivos estáticos, `/afklivedesk.js` y `/media` quedan fuera. Los estáticos de 1 KiB o más usan `ETag`,
`Last-Modified` y compresión `br`/`gzip`.

`Server.layer(options)` compone los servicios y necesita una capa `HttpServer` de `platform/bun.ts` o
`platform/node.ts`. `ServerOptions.tiktok` permite sustituir la conexión con TikTok.

## Interfaz y overlays

El panel es una sola página (`multichat.html`) con módulos en `app/`. Cada overlay lee su perfil de
`obs.overlayProfiles` y aplica los cambios en vivo mediante `overlays-fx.js`. `scene.html` compone otros overlays
en iframes. `/app/audio-player.html` reproduce sonidos y voz.

## Aplicación de escritorio

El proceso Tauri lanza el servidor como proceso auxiliar en `127.0.0.1:8090`. Gestiona las ventanas `main`,
`player` y `hud-overlay`, reproduce audio por WASAPI y aloja el módulo `tiktok_rtmp`, independiente del conector de
lectura.

## Por qué Effect

Los ámbitos y las fibras liberan sesiones y sockets, los errores tipados separan fallos permanentes de
reintentables, los servicios permiten dobles de prueba y los mismos esquemas validan entradas y definen tipos.

## Limitaciones conocidas

- El código de error `internal` está declarado pero no se envía.
- `ServerOptions.port` y `host` solo los leen las capas de plataforma.
- `packages/core/scripts/record.ts` graba muestras y no forma parte de la API.
