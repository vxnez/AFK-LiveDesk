# Guía de contribución

Gracias por ayudar. Las contribuciones más útiles son correcciones concretas, decodificadores de nuevos mensajes de
TikTok y documentación clara. Para cambios grandes, abre antes una incidencia.

Lee también [AGENTS.md](AGENTS.md), con la estructura del repositorio y las convenciones de TypeScript y Effect.

## Preparación

Necesitas [Bun](https://bun.sh) 1.4.3. Para la aplicación de escritorio, también Rust. Las pruebas en Node
requieren Node 22 o posterior; CI usa Node 24.

```sh
git clone -b canary https://github.com/vxnez/AFK-LiveDesk
cd AFK-LiveDesk
bun install
bun run dev   # http://127.0.0.1:8080
```

## Flujo de trabajo

1. Crea una rama desde `canary`.
2. Haz el cambio y añade pruebas del comportamiento.
3. Ejecuta las comprobaciones:

   ```sh
   bun run typecheck
   bun x vp check --no-fmt <archivos-modificados>
   bun run test
   bun run test:node
   cargo test --workspace   # si tocaste Rust
   ```

   Da formato a tus archivos con `bun x vp fmt <archivos>`. El ancho es de 110 columnas.

4. Actualiza la [documentación](docs/README.md) en el mismo cambio.
5. Abre un pull request contra `canary`.

### Pruebas

- Viven junto al código como `*.test.ts` en `packages/*/src`.
- No contactes con TikTok: usa los dobles de `packages/core/src/testing.ts`.
- Usa `TestClock` en lugar de esperas reales.

### Commits

Títulos breves en imperativo, de unos 72 caracteres, como `feat: add gift streak dedupe`. Separa los cambios no
relacionados.

## Cambiar el protocolo

- Modifica primero los esquemas en `packages/contracts/src`.
- Actualiza [docs/PROTOCOL.md](docs/PROTOCOL.md) y, si aplica, `packages/client/src/index.ts`.
- Un cambio incompatible incrementa `PROTOCOL_VERSION`. Un campo opcional o un tipo de evento nuevo no lo requiere.

## Añadir un tipo de evento

1. **Esquema.** En `packages/contracts/src/events.ts`, crea un `Schema.Struct` con `type: Schema.tag("nombre")`,
   `timestamp` y `msgId`, añádelo a `LiveEvent` y exporta su tipo. Usa `Schema.optionalKey` para campos que puedan
   faltar.
2. **Decodificador.** Añade una entrada a `decoders` en `packages/core/src/proto/messages.ts`. No copies código de
   los repositorios de referencia.
3. **Pruebas.** En `proto/proto.test.ts`, cubre el caso normal y los campos ausentes con `ProtoWriter`.
4. **Estadísticas.** Si cuenta en `SessionStats`, actualiza `packages/server/src/Session.ts`.
5. **Multichat.** Si debe llegar al chat unificado, adáptalo en
   `packages/server/src/multichat/normalizeTikTok.ts`.
6. **Documentación.** Añádelo a `docs/PROTOCOL.md` y a [la tabla de eventos](docs/user/library.md#eventos).

## Dependencias y límites

- Añade o actualiza paquetes en `workspaces.catalog` del `package.json` raíz.
- `bunfig.toml` rechaza versiones publicadas hace menos de 3 días.
- El cliente de navegador no admite dependencias.
- El conector no usa servicios de firma de terceros, navegadores sin interfaz ni inicio de sesión en TikTok.

## Publicación

Quien mantiene el proyecto publica siguiendo la [guía de publicación](docs/operations/release.md).

## Informar de problemas

Abre una incidencia con la versión (visible en **Actualizaciones**), los pasos para reproducirlo y los mensajes de
error. No incluyas cookies, tokens ni tráfico capturado.

## Seguridad

No abras una incidencia pública. Contacta en privado con la persona propietaria del repositorio a través de su
perfil de GitHub.

## Licencia

Al contribuir aceptas que tu aporte se publique bajo la [licencia MIT](LICENSE).
