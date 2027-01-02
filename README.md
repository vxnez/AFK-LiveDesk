<img src="apps/tauri-desktop/src-tauri/icons/128x128.png" width="72" height="72" alt="Icono de AFK Live Desk" />

# AFK Live Desk

Aplicación de escritorio y servidor de eventos en tiempo real para directos multistream. Centraliza la
actividad de TikTok LIVE, Twitch, Kick y YouTube en un solo panel, ejecuta reglas y alertas sobre eventos,
administra puntos y rankings por sala y alimenta overlays de OBS mediante URLs locales fijas.

AFK Live Desk es un proyecto independiente bajo licencia MIT. El núcleo de conexión con TikTok LIVE es de solo
lectura: usa HTTPS directo a `tiktok.com` con una cookie anónima `ttwid`, sin servicios de firma de terceros,
sin inicio de sesión de TikTok y sin navegador headless.

## Panel

El panel vive en `/multichat.html`. La barra lateral muestra todas las secciones en grupos fijos y se pliega
a un riel de iconos. El pie muestra si el servidor está activo y enlaza al repositorio oficial. La barra
superior abre el panel de conexiones de TikTok, Twitch, Kick, YouTube y OBS desde cualquier sección.

- **Inicio** reúne los contadores de la sesión y la actividad reciente.
- **Alertas y eventos** concentra la cola de lectura, las reglas unificadas y el soundboard. El TTS normaliza nombres
  decorativos, lee un emoji normal como palabra, omite rachas y patrones repetidos, y no pronuncia palabras restringidas.
  El chat sigue mostrando el mensaje original.
- **OBS Studio** deja la vista previa del overlay seleccionado junto a su URL y sus opciones.
- **Configuración** tiene cuatro secciones: Cuentas, Interfaz (tema y chat), Audio y Datos (almacenamiento y respaldos).

![Inicio](docs/images/inicio.png)

![Barra lateral cerrada](docs/images/sidebar-closed.png)

![Alertas y eventos](docs/images/alertas.png)

![OBS Studio](docs/images/obs.png)

![Configuración](docs/images/configuracion.png)

## Arquitectura

```text
packages/contracts   Esquemas Effect Schema de eventos y protocolo (PROTOCOL_VERSION)
packages/core        Conector TikTok LIVE: LiveConnection, TikTokWeb, decodificadores protobuf, demo y fakes
packages/server      SessionManager, sesión, HTTP/WS, multichat, reglas, puntos, TTS, actualizador y CLI
packages/client      Cliente AfkLiveDesk para navegador y Node, sin dependencias de runtime
apps/tauri-desktop   Shell Tauri v2 (Rust + WebView2): sidecar local, bandeja, atajos globales, HUD y RTMP
crates/afklivedesk-native  Acelerador Rust opcional para Piper TTS y empaquetado ZIP
examples/overlays    Panel Multichat, páginas de configuración/medios y overlays HTML para OBS
```

Dirección de dependencias: `contracts` ← `core` ← `server` ← `tauri-desktop`; `contracts` ← `client` (solo
tipos). El shell de escritorio inicia el servidor como sidecar en `127.0.0.1:8090` y muestra el panel en una
ventana WebView2. El servidor de línea de comandos usa `127.0.0.1:8080` por defecto para poder convivir con la
app. Los overlays de OBS son páginas HTML sin paso de compilación que se conectan al mismo servidor local.

### Multistream y RTMP

- TikTok LIVE entra por el conector propio (chat, regalos, likes, follows, shares, entradas, suscripciones,
  preguntas, espectadores, metas y fin de stream). TikTok no recibe mensajes salientes.
- Twitch, Kick y YouTube se integran como fuentes de chat y eventos en el panel unificado; el envío de mensajes
  solo se permite al destino de Twitch autorizado.
- El relay RTMP local de la app de escritorio escucha únicamente en loopback: `127.0.0.1:19350` para
  `landscape` y `127.0.0.1:19351` para `portrait`. OBS publica allí con H.264 + AAC y el relay reenvía el
  stream a TikTok; las claves de stream se mantienen solo en memoria y no se escriben en logs.
- El motor de reglas ejecuta acciones (sonidos, medios, TTS Piper local en es-MX, webhooks y alertas), puntos y rankings. Los rankings se reinician por sala y los
  rankings de Twitch no se mezclan con los de TikTok.

### Overlays y HUD

Las URLs canónicas son fijas y se sirven desde el servidor local. Aceptan `username=demo` (o `?demo=1`) para
probar sin un directo real y un `&token=` opcional cuando el servidor exige token:

- Panel: `/multichat.html?username=NAME` (vistas `#inicio`, `#chat`, `#alertas`, `#golive`, `#hud`, `#obs`, `#media`, `#config`, `#updates`). `/` también abre el panel.
- Overlays OBS: `/overlays/chat.html`, `/overlays/alerts.html`, `/overlays/goal.html?username=NAME&metric=likes&target=10000`,
  `/overlays/leaderboard.html`, `/overlays/timer.html`
  y `/overlays/hud.html`

Los overlays conservan la estética neutra de vidrio (un solo `backdrop-filter` por nivel y animaciones de
`transform`/`opacity`), las URLs fijas y la actualización de apariencia sin recargar. El HUD filtra la métrica
`VIEWERS`, usa un estilo neutro de vidrio y recibe eventos de la ventana Tauri dedicada.

## Requisitos

- Windows 10/11 de 64 bits para la app de escritorio; WebView2 está incluido en Windows actualizado.
- [Bun](https://bun.sh) 1.4.3 (fijado en `package.json`). `bun install` respeta la ventana mínima de 3 días de
  `bunfig.toml` y el parche de `@effect/vitest`.
- Rust/Cargo para compilar el shell Tauri y el crate nativo opcional.
- Node 22+ solo si vas a ejecutar las pruebas en Node (`bun run test:node`).

El motor de voz Piper y la voz `es_MX-claude-high.onnx` no viven en Git. Para TTS local completo coloca los
archivos en `packages/server/vendor/` según la estructura de `packages/server/vendor/voices/`; sin ellos el
servidor usa el respaldo en TypeScript y TTS queda limitado. Los instaladores oficiales se empaquetan con el
payload de voz.

## Inicio rápido

```sh
bun install
bun run dev          # compila el cliente y sirve el panel en http://127.0.0.1:8080
```

Abre `http://127.0.0.1:8080/` y usa `demo` como usuario para recibir eventos falsos. Para la app de escritorio:

```sh
bun run tauri:dev      # shell Tauri contra el servidor del repo (127.0.0.1:8090)
bun run tauri:sidecars # compila los sidecars del servidor y del motor nativo
bun run tauri:build    # instaladores NSIS y MSI en target/release/bundle/
```

## Comandos

| Comando                                                | Descripción                                                         |
| ------------------------------------------------------ | ------------------------------------------------------------------- |
| `bun run dev` / `bun run start`                        | Sirve el panel y los overlays de ejemplo; `dev` recarga al cambiar. |
| `bun run build`                                        | Compila los paquetes del workspace y el cliente.                    |
| `bun run typecheck`                                    | Ejecuta `tsc --noEmit` en todos los paquetes.                       |
| `bun run test` / `bun run test:node`                   | Pruebas en runtime Bun y Node.                                      |
| `bun run lint` / `bun run fmt`                         | Revisión y formato con `vp` (ancho de impresión 110).               |
| `bun run check`                                        | `vp check` más typecheck.                                           |
| `bun run native:test`                                  | Pruebas del crate Rust opcional.                                    |
| `bun run tauri:dev` / `tauri:sidecars` / `tauri:build` | Desarrollo, sidecars y empaquetado de la app Tauri.                 |

Prueba individual:

```sh
bun --bun vp test run packages/core/src/LiveConnection.test.ts
```

## Canales y contrato de nombres de release

El desarrollo ocurre en la rama `canary`; `main` recibe promociones verificadas mediante `promote:stable`. Los
tags de release siguen el contrato:

```text
<channel>-<YYYYMMDD>-<update-slug>-<HHMM>
```

- `<channel>`: `canary` o `stable`.
- `<YYYYMMDD>` y `<HHMM>`: fecha y hora local de creación del tag.
- `<update-slug>`: slug en minúsculas (`[a-z0-9]+(?:-[a-z0-9]+)*`); por defecto es
  `<versión-package>-<commit-corto>` (por ejemplo `1-2-0-c315985`) y `--slug <slug>` sustituye la parte del commit.
- Ejemplos: `canary-20261223-1-2-0-c315985-1045` y `stable-20261223-1-2-0-c315985-1100`.

Los comandos `sync:canary` y `promote:stable` solo validan y mueven código: nunca publican binarios por sí
solos. Los instaladores se publican únicamente con `--release` de forma explícita o desde GitHub Actions con
un tag `stable-*`/`canary-*` o un despacho manual con `publish_release`. Los binarios nunca entran a Git; se
adjuntan a GitHub Releases junto con `SHA256SUMS.txt`, que se genera en un directorio temporal. El actualizador
integrado (sección Actualizaciones) reconoce los tags del contrato y mantiene compatibilidad con tags
antiguos `v*` y `canary-YYYYMMDD-HHmm`.

Cada publicación de instaladores (`--release` o `--tag`) sube la versión del proyecto en todos los manifiestos y
la confirma en `canary`. `--bump minor|major|<x.y.z>` cambia el incremento y `--dry-run` muestra el plan sin
aplicarlo. Tras compilar en local solo se conservan el `.exe` y el `.msi` más recientes.

```sh
bun run sync:canary          # valida y empuja canary a los remotos configurados
bun run release:canary       # sync + instaladores + Pre-release de GitHub
bun run promote:stable --tag # sube versión, merge --no-ff a main, tag stable y push
bun run release:stable       # promote + tag + instaladores + Release oficial latest
```

El flujo completo de mantenimiento, secretos y solución de problemas está en
[docs/operations/release.md](docs/operations/release.md).

## Verificación

Antes de publicar o promover un cambio:

```sh
cargo test --manifest-path apps/tauri-desktop/src-tauri/Cargo.toml
bun run typecheck
bun x vp check --no-fmt <archivos-ts-modificados>
bun run test
bun run test:node
git diff --check
```

En Windows, `bun run test` y `bun run test:node` deben pasar ambos; los cambios de protocolo o eventos deben
actualizar `docs/PROTOCOL.md`, `packages/contracts`, el cliente y las pruebas en el mismo cambio.

## Seguridad y privacidad

- El servidor escucha en `127.0.0.1` por defecto. Si se expone fuera de loopback exige `--token` o
  `AFKLIVEDESK_TOKEN`; `--allow-no-token` solo existe como escape explícito y no recomendado.
- Las rutas `/api` y `/ws` validan `Host` y `Origin`. No coloques secretos en el directorio estático: los
  archivos estáticos y `/afklivedesk.js` se sirven sin esas comprobaciones por diseño.
- La conexión a TikTok no usa login, navegador headless ni servicios de firma de terceros. Solo observa
  eventos; nunca envía mensajes ni acciones a TikTok.
- Las claves de stream RTMP viven solo en memoria y el relay escucha exclusivamente en `127.0.0.1:19350` y
  `127.0.0.1:19351`. La app no escribe claves ni rutas sensibles en logs.
- Los diagnósticos de ffmpeg y errores del relay redactan secretos y rutas antes de mostrarse. Los tokens,
  cookies y credenciales de Twitch se guardan en el directorio de datos del usuario, no en Git ni en logs.
- El actualizador descarga instaladores de GitHub Releases y verifica el digest SHA-256 publicado cuando está
  disponible; el servidor nunca ejecuta el instalador por sí solo, solo lo hace el shell Tauri tras validar
  que sea un archivo `afklivedesk*` dentro de la carpeta temporal.
- Los datos de la app de escritorio viven en `%APPDATA%\app.afklivedesk.desktop`; el servidor CLI usa
  `~/.afklivedesk` por defecto y permite `--data-dir`. Los puntos y rankings se reinician por sala.

## Librería pública

El paquete `afklivedesk` expone `.`, `./core`, `./contracts`, `./client`, `./testing`, `./bun`, `./node` y
`./afklivedesk.js`. El cliente de navegador no tiene dependencias de runtime y los overlays lo consumen desde
`/afklivedesk.js`. Consulta [docs/user/library.md](docs/user/library.md) para el conector, contratos, fakes y
tipos de eventos.

## Documentación

- [Índice de documentación](docs/README.md)
- [App de escritorio](docs/user/desktop.md) y [Multichat](docs/user/multichat.md)
- [Overlays](docs/user/overlays.md), [acciones](docs/user/actions.md), [puntos](docs/user/points.md) y
  [servidor](docs/user/server.md)
- [Protocolo de comunicación](docs/PROTOCOL.md) y [arquitectura](docs/ARCHITECTURE.md)
- [Guía de contribución](CONTRIBUTING.md) y [runbook de releases](docs/operations/release.md)

## Limitaciones conocidas

- El protocolo web privado de TikTok LIVE puede cambiar sin aviso; revisa los términos de uso de TikTok antes
  de usarlo en producción.
- No hay cursor de reanudación (`im/fetch` firmado): una reconexión puede perder eventos. Los duplicados se
  deduplican por `msgId` en un conjunto acotado de los últimos 5000.
- Las IP de VPN o centros de datos pueden ser rechazadas por TikTok.
- Las estadísticas se reinician por stream cuando `Connected` trae un room ID nuevo; las reconexiones a la
  misma sala conservan los totales.

## Licencia

MIT. Consulta [LICENSE](LICENSE). Las voces y binarios de Piper, las fuentes y los archivos de terceros
conservan sus licencias originales.
