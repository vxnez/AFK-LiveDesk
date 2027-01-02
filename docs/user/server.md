# Servidor

El servidor `afklivedesk` mantiene una conexión por canal de TikTok, comparte sus eventos por WebSocket y ofrece
una API REST. La aplicación de escritorio lo ejecuta automáticamente. Esta guía es para usarlo por separado.

## Arrancar

Desde una copia del repositorio, con Bun:

```sh
bun install
bun run start   # compila el cliente y sirve examples/overlays en http://127.0.0.1:8080
bun run dev     # igual, y recarga cuando cambia el código del servidor

bun packages/server/src/bin.ts --static examples/overlays --watch canal --token secreto
```

`bun run build:binaries` genera ejecutables independientes. El HUD flotante, la transmisión RTMP y los atajos
globales requieren la aplicación de escritorio.

## Opciones

| Opción | Variable | Descripción |
| --- | --- | --- |
| `-p, --port <n>` | `PORT` | Puerto. `8080` por defecto; `0` elige uno libre |
| `--host <dir>` | `HOST` | Interfaz. `127.0.0.1` por defecto |
| `--token <secreto>` | `AFKLIVEDESK_TOKEN` | Exige un token en la API y el WebSocket |
| `-w, --watch <usuario>` | `AFKLIVEDESK_WATCH` | Mantiene la conexión con un canal. Repetible o separado por comas |
| `--static <dir>` | | Carpeta de páginas que se sirven |
| `--data-dir <dir>` | `AFKLIVEDESK_DATA_DIR` | Carpeta de datos. `~/.afklivedesk` por defecto |
| `--allow-origin <url>` | | Permite otro origen web. Repetible |
| `--allow-host <nombre>` | | Acepta otra cabecera Host. Repetible |
| `--allow-no-token` | | Permite escuchar fuera de localhost sin token. No recomendado |
| `--log-requests` | | Registra cada petición HTTP |
| `-h, --help` | | Muestra la ayuda |
| `-v, --version` | | Muestra la versión |
| | `AFKLIVEDESK_PIPER_DIR` | Carpeta del motor Piper |
| | `AFKLIVEDESK_VOICES_DIR` | Carpeta de voces Piper |

## Seguir canales

Sin `--watch`, la conexión empieza cuando se suscribe el primer cliente y termina 60 segundos después de que se va
el último. Si el canal está desconectado, se comprueba cada 30 segundos. Con `--watch`, la sesión permanece activa.
El usuario `demo` genera eventos ficticios.

## Acceso remoto

Para acceder desde otro equipo usa `--host 0.0.0.0` junto con `--token`. Sin token, el servidor se niega a
arrancar fuera de localhost. Envía el token como `Authorization: Bearer <token>` o `?token=`.

Fuera de localhost y sin `--allow-host`, se acepta cualquier cabecera Host y el token es la única protección. Con
`--allow-no-token`, cualquiera que alcance el puerto puede editar reglas, subir archivos y borrar puntos.

## Seguridad

- Una lista de hosts permitidos bloquea ataques de DNS rebinding.
- La comprobación de `Origin` impide que otras webs usen el servidor desde el navegador.
- Esas comprobaciones cubren `/api` y `/ws`. No guardes secretos en la carpeta estática.
- Las entradas se validan contra los esquemas.
- Cada WebSocket sigue hasta 20 canales. Los clientes lentos pierden los mensajes más antiguos y se desconectan si
  su búfer supera 1 MiB.

## Integrarlo en otro programa

```ts
import { layer, runMain } from "afklivedesk/node"; // o "afklivedesk/bun"
import * as Layer from "effect/Layer";

runMain(
  Layer.launch(layer({ port: 8080, token: process.env.AFKLIVEDESK_TOKEN, sessions: { watch: ["canal"] } })),
);
```

`Server.layer(options)`, de la entrada principal, construye rutas y sesiones y necesita una capa `HttpServer`.
Al integrarlo tú defines `token` y `allowedHosts`. Pasa `clientBundle` para servir `/afklivedesk.js` y `dataDir`
para conservar reglas, puntos y archivos.

## API

Los clientes se conectan a `ws://127.0.0.1:8080/ws` o, para el flujo unificado, a `/ws/multichat`. La referencia
completa está en el [protocolo](../PROTOCOL.md).
