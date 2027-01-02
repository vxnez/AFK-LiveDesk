# Protocolo

Protocolo JSON entre el servidor de AFK Live Desk y sus clientes. Los esquemas están en
[`packages/contracts`](../packages/contracts/src) y prevalecen si hay diferencias.

Versión actual: **2** (`PROTOCOL_VERSION` en `packages/contracts/src/protocol.ts`).

## Conexión

```text
ws://HOST:PORT/ws          wss:// detrás de un proxy TLS
```

Por defecto `ws://127.0.0.1:8080/ws` (8090 en la aplicación de escritorio). Cada trama de texto es un mensaje JSON
y el servidor envía `hello` primero.

### Autenticación

Solo con `--token` o un `authorize` propio. Usa `Authorization: Bearer <token>` o `?token=<token>`; la cabecera
tiene prioridad. Un token ausente o incorrecto devuelve `401` (`{"error":"Unauthorized"}`).

### Host y Origin

- **Host** debe estar permitido (por defecto `localhost`, `127.0.0.1`, `[::1]`). Si no, `403`.
- **Origin**, si se envía, debe coincidir con el del servidor o estar en `allowedOrigins`. Si no, `403`.
- Las peticiones sin `Origin` se aceptan.

## Mensajes

### Del cliente al servidor

```ts
{ action: "subscribe", username: string, events?: LiveEventType[], replay?: boolean, actions?: boolean }
{ action: "unsubscribe", username: string }
```

- `subscribe` sustituye cualquier suscripción previa al mismo usuario.
- `username` se normaliza: `@Name`, `name` y `tiktok.com/@name` son válidos.
- Sin `events` llegan todos los tipos; con `[]`, solo el estado.
- `replay: true` envía antes los eventos recientes. `actions: true` incluye mensajes `action`.
- Un socket sigue hasta `maxSubscriptionsPerSocket` canales (20 por defecto).

### Del servidor al cliente

```ts
{ type: "hello", protocolVersion: number, serverVersion: string }
{ type: "event", username: string, event: LiveEvent, replay?: true }
{ type: "status", username: string, status: SessionStatus }
{ type: "action", username: string, action: FiredAction }
{ type: "error", code: ErrorCode, message: string }
```

- `hello` llega una vez por conexión.
- `event` incluye `replay: true` solo en eventos del historial.
- `status` llega al suscribirse, en cada cambio de estado y como máximo una vez por segundo si cambian las cifras.
- `action` solo llega con `actions: true`, nunca se repite y `events` no lo filtra.
- `error` se refiere al último mensaje. La conexión sigue abierta.

Orden al suscribirse: `status`, eventos repetidos del más antiguo al más nuevo y después mensajes en vivo.

### Historial

Con `replay: true` se envían los últimos **50** eventos, sin likes ni espectadores. Cada publicación se entrega una
vez, salvo pérdidas por lentitud del suscriptor. Los eventos en cola que salieron del historial, los likes y los
espectadores pueden llegar después de eventos repetidos más recientes.

El cliente `AfkLiveDesk` vuelve a pedir el historial al reconectar y omite los eventos repetidos con un `msgId` ya
entregado. Los identificadores ausentes, vacíos o `"0"` nunca se omiten.

### Suscripción por URL

```text
ws://localhost:8080/ws?username=canal&events=chat,gift&replay=1&actions=1
```

Los nombres desconocidos en `events` se ignoran. `replay` y `actions` solo se activan con `1`.

## Códigos de error

| `code` | Cuándo |
| --- | --- |
| `invalid_message` | JSON inválido, mensaje no reconocido o más de 16 KB |
| `invalid_username` | Usuario de TikTok no válido |
| `too_many_subscriptions` | Se alcanzó el límite de suscripciones |
| `internal` | Reservado; no se envía |

## API REST

Todas las rutas salvo `/api/health`, `/media/:file` y los estáticos pasan por las comprobaciones anteriores. Los
errores tienen la forma `{"error": "mensaje"}`.

### Sesiones y reglas clásicas

| Método y ruta | Respuesta | Notas |
| --- | --- | --- |
| `GET /api/health` | `200 {ok: true, protocolVersion}` | Sin comprobaciones |
| `GET /api/sessions` | `200 {sessions: SessionInfo[]}` | Sesiones activas |
| `GET /api/sessions/:username` | `200 SessionStatus` | `404` si no hay sesión |
| `PUT` o `POST /api/sessions/:username` | `200 SessionStatus & {watching: true}` | Mantiene la sesión, como `--watch` |
| `DELETE /api/sessions/:username` | `200 {ok: true}` | Deja de mantenerla |
| `POST /api/sessions/:username/simulate` | `200 {ok: true, event}` | Inyecta un evento en una sesión activa |
| `GET /api/gifts` | `200 {gifts: GiftInfo[]}` | Catálogo ordenado por precio, en caché una hora |
| `GET /api/rules` | `200 RuleSet` | Reglas y `revision` |
| `PUT /api/rules` | `200 RuleSet` | Envía la última `revision` leída. `409` si cambió. Hasta 1 MB |
| `POST /api/rules/:id/test` | `200 {ok: true, action}` | Cuerpo `{username}`. La acción lleva `test: true` |

El cuerpo de `simulate` es un evento sin `timestamp` ni `msgId`:

```json
{
  "type": "follow",
  "user": { "userId": "1", "uniqueId": "tester", "nickname": "Tester", "profilePictureUrl": "" }
}
```

### Medios y voz

| Método y ruta | Respuesta | Notas |
| --- | --- | --- |
| `GET /api/media` | `200 {media: MediaItem[], directory?}` | Del más nuevo al más antiguo |
| `POST /api/media` | `201 MediaItem` | Bytes del archivo, `Content-Type` y `X-File-Name` codificado. Hasta 25 MB |
| `PATCH /api/media/:id` | `200 MediaItem` | `{name}`. Renombra el archivo y actualiza las referencias |
| `DELETE /api/media/:id` | `200 {ok: true}` | |
| `POST /api/media/reveal` | `200 {ok: true, directory}` | Abre la carpeta |
| `POST /api/media/:id/reveal` | `200 {ok: true, directory, path}` | Muestra el archivo |
| `GET /api/sounds/search?q=&page=` | `200 SoundSearchResponse` | MyInstants. `q` de 1 a 100 caracteres, `page` de 1 a 50 |
| `GET /api/media/search?type=&q=` | `200` | `type` es `image` (Openverse) o `video` (Wikimedia Commons) |
| `POST /api/media/import` | `201 MediaItem` | `{url, name?}`. Copia un resultado permitido a la biblioteca |
| `GET /media/:file` | `200` | Sin protección. Caché de un año. `Range` solo en Bun |
| `GET /api/tts/voices` | `200 PiperStatus` | Disponibilidad de Piper y voces locales |
| `GET /api/tts/speak?voice=&text=&rate=` | `200 audio/wav` | `text` de 1 a 600 caracteres, `rate` de 0.5 a 2. Admite `?token=` |
| `POST /api/tts/control` | `200` | Controla la cola de voz |

### Puntos

Funcionan sin sesión activa. `platform` es opcional (`tiktok`, `twitch`, `kick`, `youtube`).

| Método y ruta | Respuesta | Notas |
| --- | --- | --- |
| `GET /api/sessions/:username/points` | `200 PointsLeaderboard` | `limit` 1–200 (50), `offset`, `q`, `platform` |
| `DELETE /api/sessions/:username/points` | `200 {ok: true}` | Pone los puntos en 0 y conserva los ajustes |
| `PUT /api/sessions/:username/points/settings` | `200 PointsSettings` | Objeto completo |
| `GET /api/sessions/:username/points/:userId` | `200 ViewerPoints` | `platform` por defecto `tiktok` |
| `PATCH /api/sessions/:username/points/:userId` | `200 ViewerPoints` | `{delta}` o `{set}`. Nunca baja de 0 |

### Códigos de estado

| Código | Significado |
| --- | --- |
| `400` | Entrada no válida |
| `401` | Token ausente o incorrecto |
| `403` | Host u Origin no permitido |
| `404` | Recurso inexistente |
| `405` | Método no admitido |
| `409` | Revisión obsoleta; el cuerpo incluye la actual |
| `413` | Cuerpo demasiado grande |
| `415` | Tipo de contenido no admitido |
| `500` | No se pudo guardar |
| `502` | Falló un servicio externo |
| `503` | Función no disponible, por ejemplo sin carpeta de datos o sin Piper |
| `504` | Tiempo de síntesis agotado |

## Multichat

Los esquemas están en [`multichat.ts`](../packages/contracts/src/multichat.ts). `MULTICHAT_PROTOCOL_VERSION` es 1.

`/ws/multichat` envía mensajes `hello`, `snapshot`, `events`, `status`, `room.reset`, `action`,
`overlay.control`, `soundboard.play`, `settings.update` y `error`.

| Ruta | Uso |
| --- | --- |
| `GET /api/multichat/status` | Estado de plataformas, OBS y estadísticas |
| `GET /api/multichat/history` | Eventos recientes |
| `GET /api/multichat/event-catalog` | Tipos de evento por plataforma |
| `GET /api/multichat/settings` | Ajustes |
| `PUT /api/multichat/settings/{twitch,kick,youtube,chat,obs,alerts,tts}` | Guarda una sección |
| `/api/multichat/tiktok`, `/api/multichat/twitch` | Conecta o desconecta |
| `POST /api/multichat/connectors/:platform/{connect,disconnect}` | Conecta o desconecta Kick y YouTube |
| `/api/multichat/twitch/auth` | Autorización de Twitch |
| `POST /api/multichat/twitch/messages` | Envía un mensaje a Twitch |
| `/api/multichat/obs`, `/api/multichat/obs/scenes` | Conexión y escenas de OBS |
| `/api/multichat/rules` | Lee y guarda reglas unificadas |
| `POST /api/multichat/simulate` | Genera un evento de prueba |
| `POST /api/overlays/alerts/control` | `skip`, `clear`, `mute` o `unmute` |
| `/api/soundboard`, `/api/soundboard/:id`, `POST /api/soundboard/:id/play` | Pads del soundboard |
| `GET /api/backup/export`, `POST /api/backup/import` | Respaldo en `.zip` |

### Perfiles y presets de overlays

`PUT /api/multichat/settings/obs` acepta `overlayProfiles` (`chat`, `alerts`, `goal`, `leaderboard`, `timer`,
`hud`, `scene`) y combina cada perfil campo a campo. `timer`, `hud` y `scene` parten de los valores por defecto y
no heredan `obs.appearance`.

- `design`: `classic` (por defecto), `solid`, `outline`, `bubble`, `stripe`, `minimal`, `poster`, `banner`,
  `compact`, `segments`, `ring`, `podium`, `cards`, `digital`, `spread`, `mirror` o `column`.
- `fontFamily`: `rubik` (por defecto), `inter`, `alata`, `instrument-sans` o `spline-mono`.
- `fontWeight`: `auto` (por defecto), `regular`, `medium` o `bold`.
- `textEffect`: `none`, `shadow` (por defecto) u `outline`.
- `highlightColor`: `#rrggbb` o `null`.
- `anchor`: `auto` (por defecto) o `<top|middle|bottom>-<left|center|right>`.
- `direction`: `up` (por defecto) o `down`.
- `animation`: `auto` (por defecto), `none`, `fade`, `slide` o `pop`.
- `content`: mapa de booleanos, números y textos (hasta 200 caracteres) que sustituye parámetros de la URL.
- `options`: mismo formato, para opciones de estilo propias. Los presets las conservan.

Enviar `content` u `options` reemplaza el mapa entero. `appearancePresets` se combina con los guardados, o los
reemplaza con `replaceAppearancePresets: true`. El cuerpo admite 256 KB.

### Ajustes de alertas

`PUT /api/multichat/settings/alerts` acepta `alertLanguage` (`"es-MX"` por defecto, o `"en"`) y `ttsOnlySpanish`
(`true` por defecto), con un límite de 4 KB.

### Simulación y estadísticas

`POST /api/multichat/simulate` recibe `platform`, `type` y los campos del evento. Los eventos simulados llevan
`simulated: true` y nunca se envían a las plataformas.

- Con `live: true` (por defecto) recorren el flujo real: historial, difusión, reglas con sus efectos y puntos para
  el canal de TikTok configurado.
- Con `live: false` o un `ruleId` solo devuelven las acciones que se ejecutarían.

Al cambiar de sala de TikTok se difunde
`{ "type": "room.reset", "platform": "tiktok", "roomId": "<sala>", "reason": "room-opened" | "room-reconnected" }`.
Los puntos y contadores no se reinician.

`stats.platforms` contiene contadores reales por plataforma, sin eventos simulados. `peakViewers` es `null` hasta
recibir un dato. `PlatformStatus.live` solo es verdadero si la plataforma informó que el canal está en directo.

## Moderación

El servidor modera todos los eventos antes de publicarlos. Un comentario bloqueado no se emite, uno censurado
llega con `***` y los nombres llegan normalizados o sustituidos. Cuando un evento unificado cambia, `source`
puede sustituirse por `{ "moderated": true }`. Los esquemas están en `packages/contracts/src/moderation.ts`.

| Método y ruta                  | Descripción                                                                 |
| ------------------------------ | --------------------------------------------------------------------------- |
| `GET /api/moderation`          | `ModerationState`: ajustes, versión, diccionario y registro.                |
| `PUT /api/moderation`          | Guarda `ModerationSettings` y devuelve el nuevo estado.                     |
| `POST /api/moderation/check`   | `{ text, contentType? }` → `ModerationVerdict`, sin registrar.              |
| `GET /api/moderation/export`   | Expresiones propias y excepciones.                                          |
| `POST /api/moderation/import`  | `{ entries, allowedWords? }`. Combina con lo existente.                     |
| `POST /api/moderation/undo`    | `{ id }` → `{ ok }`.                                                        |
| `POST /api/moderation/reload`  | Relee el archivo de ajustes.                                                |
| `DELETE /api/moderation/log`   | Vacía el registro.                                                          |

`MultichatStatus.moderation` (`{ total, lastAlert? }`) aparece tras la primera intervención y no incluye
contenido. `GET /api/tts/speak` responde `422` si el texto está bloqueado. `POST /api/sessions/:username/simulate`
responde `{ ok: true, moderated: true }` cuando descarta el evento, y `POST /api/multichat/simulate` devuelve un
evento `system` con `originalType: "moderated"`.

## Actualizaciones

Consultan los releases de `vxnez/AFK-LiveDesk`, con `gh` como respaldo.

- `GET /api/updates/check?channel=stable|canary` devuelve `available`, `channel`, `currentVersion`, `latestTag`,
  `latestTitle`, `publishedAt`, `notes`, `assetName`, `assetSize`, `downloadUrl`, `source` y, si falla, `error`.
- `PUT /api/updates/channel` con `{ "channel": "stable" | "canary" }` guarda el canal.
- `POST /api/updates/install` inicia la descarga en la carpeta temporal. `409` si ya hay una. El servidor nunca
  ejecuta el instalador.
- `GET /api/updates/status` devuelve `idle`, `checking`, `downloading`, `downloaded` o `error`.

La aplicación ejecuta `install_update_package` con la ruta descargada, valida que esté en la carpeta temporal y
abre el instalador. `open_installer_folder` solo muestra el archivo.

## Tipos de evento

Todo evento tiene `type`, `timestamp` (ms Unix) y normalmente `msgId`.

```ts
{
  userId: string;
  uniqueId: string;          // usuario sin @
  nickname: string;
  profilePictureUrl: string;
  isModerator?: boolean;
  isSubscriber?: boolean;
  isFollower?: boolean;
  isGifter?: boolean;
  gifterLevel?: number;
  followerCount?: number;
  followingCount?: number;
  followStatus?: "none" | "follower" | "friend";
}
```

| `type` | Campos |
| --- | --- |
| `chat` | `user`, `comment`, `emotes: Emote[]` |
| `chatDelete` | `msgIds` de mensajes borrados, `userIds` de sus autores (a menudo vacío) |
| `gift` | `user`, `giftId`, `giftName`, `giftImageUrl`, `diamondCount`, `repeatCount`, `streaking`, `totalDiamonds`, `groupId`, `receiver?: {userId, nickname}` |
| `like` | `user`, `likeCount`, `totalLikeCount` |
| `follow`, `share`, `join` | `user` |
| `subscribe` | `user`, `subMonth` |
| `question` | `user`, `question` |
| `emote` | `user`, `emotes: Emote[]` |
| `viewers` | `viewerCount`, `topViewers: {user, coinCount, rank}[]` |
| `streamEnd` | `reason: "ended" \| "suspended"` |
| `goal` | `goalId`, `description`, `goals: GoalItem[]`, `contributors: GoalContributor[]`, `endsAt?` |

- `Emote` es `{ emoteId, imageUrl }`.
- `GoalItem` es `{ kind: "gift" | "other", giftId?, giftName?, giftImageUrl?, progress, target }`.
  `GoalContributor` es `{ user: { userId, nickname, profilePictureUrl }, count }`. Cada evento `goal` reemplaza el
  estado anterior de ese `goalId`.
- En un combo, cada repetición llega con `streaking: true`. Usa el evento final (`streaking: false`) para alertas
  y totales.

## Estado de sesión

```ts
interface SessionStatus {
  username: string;
  state: "idle" | "waiting" | "connecting" | "live" | "error";
  roomId?: string;
  title?: string;
  owner?: { userId; uniqueId; nickname; profilePictureUrl; followerCount };
  liveSince?: number;       // inicio de la conexión actual
  streamStartedAt?: number; // inicio del directo según TikTok
  coverUrl?: string;
  error?: string;
  stats: SessionStats;
}

interface SessionStats {
  likes: number;
  diamonds: number; // monedas de combos terminados
  follows: number;
  shares: number;
  joins: number;
  chats: number;
  viewers: number;
  peakViewers: number;
}
```

| `state` | Significado |
| --- | --- |
| `idle` | Sin conexión ni intentos |
| `waiting` | Canal desconectado; se reintenta cada 30 s |
| `connecting` | Conectando o reconectando |
| `live` | Recibiendo eventos |
| `error` | Fallo. `UserNotFound` detiene la sesión; otros se reintentan |

`SessionInfo` añade `watching` y `subscribers`. Las cifras se reinician con cada sala nueva.

## Acciones

### Reglas unificadas

`UnifiedRule` tiene `id`, `name`, `enabled`, `platforms`, `trigger` y `steps` (hasta 10), y opcionalmente
`allowedRoles`, `introSound`, `cooldown`, `userCooldown` y `priority` (0–1000). Se guardan hasta 200 en
`{revision, rules}`.

### Reglas clásicas

Definidas en [`rules.ts`](../packages/contracts/src/rules.ts).

- `Rule`: `id`, `name`, `enabled`, `trigger`, `steps`, `cooldown?`, `userCooldown?`.
- Disparadores: `gift`, `follow`, `share`, `subscribe`, `chat`, `join` y `likes`.
- `from` en `chat` y `join`: `everyone`, `followers`, `friends`, `subscribers` o `moderators`. `minFollowers` fija
  un mínimo de seguidores.
- Variables como `{nickname}`, `{comment}`, `{followers}` y `{points}`.
- `FiredAction`: `id`, `ruleId`, `ruleName`, `timestamp`, `user`, `test` y `steps` ya resueltos.

### Pasos

Ambos tipos de regla comparten estos pasos:

- `sound`: `url` `/media/<archivo>` o `http(s)`.
- `speak`: `{text, rate?, pitch?, volume?, voice?}`. Una voz `piper:` usa Piper, que ignora `pitch`. El texto se
  normaliza y filtra antes de leerse; un nombre ilegible se sustituye por `Alguien`.
- `obsScene`: `{scene, revertAfter?}`.
- `obs`: `{action: "set_scene" | "toggle_source" | "set_source_visible", sceneName?, sourceName?, visible?}`.
- `counter`: `{op: "increment" | "decrement" | "set" | "reset", key, value?}`. Se lee con `{count:<key>}`.
- `webhook`: `{url, method?, body?}`. `method` es `POST`, `PUT` o `GET`. Las variables se codifican en la URL y se
  escapan en cuerpos JSON. Sin `body` se envía `{rule, event, user, vars, timestamp}`.

El reproductor `/app/audio-player.html` ejecuta `sound` y `speak`; el servidor ejecuta el resto.

### Medios y puntos

- `MediaItem`: `id`, `name`, `kind`, `contentType`, `size`, `url`, `createdAt`.
- `PointsLeaderboard`: `{settings, viewers, total}`.
- `ViewerPoints`: `userId`, `uniqueId`, `nickname`, `profilePictureUrl`, `points`, `coins`, `messages`,
  `firstSeen`, `lastSeen`, `platform?`.
- `PointsSettings`: `perMessage`, `messageCooldownSeconds`, `likesPerPoint`, `perCoin`, `perFollow`, `perShare`,
  `perSubscribe`, `perJoin`.

## Versiones

- Un cambio incompatible (quitar o renombrar campos o tipos, exigir un campo opcional o cambiar su significado)
  incrementa `PROTOCOL_VERSION`.
- Los cambios aditivos no lo incrementan. Los clientes deben ignorar campos y tipos desconocidos.
- La versión 2 elimina `SessionStatus.hlsUrl` y el paso `media`.
- El cliente avisa en consola si la versión no coincide, pero sigue conectado.
