# Biblioteca de código

El paquete `afklivedesk` (`packages/server`) reúne el conector, el cliente y los contratos. Usa la versión 4 de
Effect. El paquete no está publicado en npm, así que úsalo desde una copia del repositorio.

| Importación | Uso |
| --- | --- |
| `afklivedesk` | Servidor (`Server.layer`) |
| `afklivedesk/core` | Leer un TikTok LIVE desde un programa Effect, sin servidor |
| `afklivedesk/client` | Conectarse a un servidor en marcha desde una página, Bun o Node |
| `afklivedesk/contracts` | Esquemas de eventos y del protocolo |
| `afklivedesk/testing` | Dobles de prueba que no contactan con tiktok.com |
| `afklivedesk/bun`, `afklivedesk/node` | Capas HTTP para cada entorno |
| `afklivedesk/afklivedesk.js` | Cliente empaquetado para navegador, servido en `/afklivedesk.js` |

## Conector (`afklivedesk/core`)

```ts
import { LiveConnection } from "afklivedesk/core";
import { Effect, Stream } from "effect";

LiveConnection.events("canal").pipe(
  Stream.runForEach((e) => Effect.log(e.type, e.timestamp)),
  Effect.provide(LiveConnection.layer()),
  Effect.runPromise,
);
```

- `LiveConnection.events(username, options)`: un `Stream` de `LiveEvent` normalizados.
- `LiveConnection.connect(username, options)`: un `Stream` con `Connected`, `Event`, `Raw` y `Disconnected`.
  `Raw` entrega cada mensaje original si activas `includeRaw`.
- `LiveConnection.layer(options)`: capas por defecto con `fetch` y el `WebSocket` global.
- Opciones: `roomId`, `wsHosts`, `includeHistory`, `includeRaw`, `reconnect`, `heartbeatInterval`, `idleTimeout`
  y `connectTimeout`. Este último se aplica por separado a la búsqueda de sala, a las cookies y a cada apertura de
  socket.

Los errores (`UserNotFound`, `UserOffline`, `TikTokRequestError`, `SocketOpenFailed` y `ReconnectFailed`, unidos en
`ConnectError`) se capturan con `Effect.catchTag`.

El conector gestiona reconexiones, esperas y duplicados. Un socket sin datos durante `idleTimeout` (60 s por
defecto) se reconecta. Interrumpir el stream cierra el socket.

Otras exportaciones:

- `TikTokWeb`: búsqueda de sala (`getRoomStatus`) y catálogo de regalos (`getGifts`). `TikTokWeb.layerWith()`
  acepta tu propio `HttpClient`.
- `decodeLiveEvent(rawMessage)` e `isSupportedMethod(method)`: decodifican mensajes originales.
- `demoEvents`: flujo infinito de eventos ficticios.
- Tipos: `LiveEvent`, `LiveEventOf`, `LiveEventType`, `LiveUser`, `RawMessage`, `RoomStatus`.

## Cliente (`afklivedesk/client`)

No tiene dependencias ni código de Effect, y confía en los eventos del servidor sin validarlos.

```html
<script type="module">
  import { AfkLiveDesk } from "/afklivedesk.js";

  const live = new AfkLiveDesk();
  live.on("chat", (e) => console.log(`${e.user.nickname}: ${e.comment}`));
  live.on("gift", (e) => {
    if (e.streaking) return;
    console.log(`${e.user.nickname}: ${e.repeatCount}× ${e.giftName} (${e.totalDiamonds})`);
  });
</script>
```

```ts
import { AfkLiveDesk } from "afklivedesk/client";

const live = new AfkLiveDesk({ username: "demo", server: "ws://127.0.0.1:8080/ws" });
live.on("*", (e) => console.log(e.type));
```

| Opción | Por defecto | Significado |
| --- | --- | --- |
| `username` | `?username=` o `"demo"` | Canal que se sigue |
| `server` | `/ws` del mismo host | URL del WebSocket. Obligatoria fuera de una página |
| `token` | `?token=` | Token de acceso |
| `events` | todos | Tipos que se reciben. `[]` solo recibe el estado |
| `replay` | `false` | Pide los últimos 50 eventos al conectar |
| `actions` | `false` | Recibe como `"action"` las acciones de las reglas de `/api/rules` |
| `WebSocket` | `WebSocket` global | Constructor alternativo |
| `reconnect` | `true` | Reconecta con espera creciente de 500 ms a 10 s |

- `live.on(type, handler)` devuelve una función para quitar el manejador.
- Los eventos reciben `(event, meta)`, con `meta.replay` y `meta.username`. `"*"` los recibe todos.
- `"status"`, `"hello"`, `"error"`, `"open"` y `"close"` reciben sus propios datos.
- `"action"` recibe `(action, meta)` y no llega a `"*"`.
- Si un manejador lanza un error, se registra y los demás continúan.
- Con `replay`, el cliente omite eventos repetidos cuyo `msgId` ya entregó (recuerda los últimos 1000). Nunca
  filtra eventos en vivo.
- `live.gifts()` devuelve el catálogo de regalos (`GiftInfo[]`), ordenado por precio.

`bun run build` genera `packages/client/dist/afklivedesk.js`.

## Contratos (`afklivedesk/contracts`)

Cada esquema es un [Effect `Schema`](https://effect.website) que sirve para validar y para derivar tipos.

- Eventos: `LiveEvent`, un esquema por tipo (`ChatEvent`, `GiftEvent`…) y `LIVE_EVENT_TYPES`.
- Protocolo: `ClientMessage`, `ServerMessage`, `SessionStatus`, `SessionStats` y `PROTOCOL_VERSION`.
- Multichat, reglas, puntos y voz: esquemas en `multichat.ts`, `rules.ts`, `points.ts` y `tts.ts`.
- Utilidades: `normalizeUsername` y `Username`.

```ts
import { LiveEvent, normalizeUsername } from "afklivedesk/contracts";
import * as Schema from "effect/Schema";

normalizeUsername("https://www.tiktok.com/@SomeOne/live"); // "someone"
const isEvent = Schema.is(LiveEvent);
```

## Pruebas (`afklivedesk/testing`)

- `FakeWebSocket` y `fakeWebSocketLayer`: socket programable que registra lo enviado.
- `fakeTikTokWebLayer`: búsquedas de sala sin red.
- `chatFrame` y `streamEndFrame`: constructores de tramas protobuf.

Para lo que dependa del tiempo usa `TestClock`.

## Eventos

Cada evento tiene `type`, `timestamp` (ms Unix) y normalmente `msgId`. Un usuario tiene esta forma:

```ts
{ userId, uniqueId /* @usuario */, nickname, profilePictureUrl,
  isModerator?, isSubscriber?, isFollower?, isGifter?, gifterLevel? }
```

| `type` | Campos |
| --- | --- |
| `chat` | `user`, `comment`, `emotes[]` |
| `chatDelete` | `msgIds[]` de los mensajes borrados, `userIds[]` |
| `gift` | `user`, `giftId`, `giftName`, `giftImageUrl`, `diamondCount`, `repeatCount`, `streaking`, `totalDiamonds`, `groupId`, `receiver?` |
| `like` | `user`, `likeCount`, `totalLikeCount` |
| `follow` / `share` / `join` | `user` |
| `subscribe` | `user`, `subMonth` |
| `question` | `user`, `question` |
| `emote` | `user`, `emotes[]` |
| `viewers` | `viewerCount`, `topViewers[]` |
| `streamEnd` | `reason`: `ended` \| `suspended` |
| `goal` | `goalId`, `description`, `goals[]` (`kind`, `progress`, `target`, datos del regalo), `contributors[]` (`user`, `count`), `endsAt?` |

Durante un combo, los regalos llegan con `streaking: true`. Usa el evento final, con `streaking: false`, para
alertas y totales. Las definiciones completas están en
[`events.ts`](../../packages/contracts/src/events.ts) y en el [protocolo](../PROTOCOL.md).
