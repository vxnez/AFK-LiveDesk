# Guía de publicación

Para quienes mantienen el proyecto. AFK Live Desk se distribuye como instaladores de Windows (`.exe` NSIS y
`.msi`) en GitHub Releases. Git guarda solo código, pruebas y configuración.

## Canales

| Canal | Rama | Uso |
| --- | --- | --- |
| Canary | `canary` | Desarrollo continuo. Publica prelanzamientos |
| Estable | `main` | Recibe promociones validadas desde `canary`. Publica la versión oficial |

## Comandos

| Comando | Qué hace |
| --- | --- |
| `bun run sync:canary` | Valida y sube `canary` |
| `bun run release:canary` | Sube la versión, sube `canary` y publica un prelanzamiento |
| `bun run promote:stable` | Valida, fusiona `canary` en `main` con `--no-ff` y sube `main` |
| `bun run promote:stable --tag` | Además sube la versión y crea una etiqueta `stable-*`, que inicia la publicación en CI |
| `bun run release:stable` | Promueve, etiqueta, compila y publica la versión oficial |
| `bun run version:bump [incremento]` | Escribe la siguiente versión en todos los manifiestos, sin confirmar |
| `bun run installers:prune` | Borra instaladores locales antiguos |

Opciones de los comandos de publicación: `--bump <patch|minor|major|x.y.z>`, `--slug <texto>`,
`--message "<notas>"` (estable) y `--dry-run`.

La validación ejecuta `typecheck`, `test` y `test:node`.

## Flujo habitual

```sh
git add -A && git commit -m "feat: nueva función"
bun run sync:canary

bun run release:stable --dry-run
bun run release:stable --message "Notas de la versión"
```

`release:stable` hace lo siguiente:

1. Comprueba que `canary` no tenga cambios pendientes y que `main` local incluya todo lo de `origin/main`.
2. Ejecuta la validación.
3. Confirma la nueva versión en `canary` y la sube.
4. Fusiona en `main`, crea la etiqueta y sube la rama junto con esa única etiqueta. Las demás etiquetas locales
   no se suben.
5. Incrusta la etiqueta en el servidor, compila los instaladores y borra los anteriores.
6. Publica los instaladores y `SHA256SUMS.txt` en GitHub Releases.
7. Vuelve a `canary`.

Si falla una subida a cualquier remoto, el proceso se detiene antes de compilar o publicar.

## Versión

Cada publicación usa una versión mayor que todas las anteriores. Por defecto sube el parche (`3.0.0` → `3.0.1`).
`sync:canary`, `promote:stable` sin etiqueta y `tauri:build` no la cambian.

`scripts/release-version.ts` la escribe en los `package.json`, `tauri.conf.json`, `bun.lock`, `Cargo.toml` y
`Cargo.lock`.

Si preparaste una versión con `bun run version:bump 3.1.0`, publícala con `bun run release:stable --bump 3.1.0`.
Sin `--bump`, el comando la incrementaría otra vez.

## Etiquetas

```text
<canal>-<AAAAMMDD>-<versión>-<commit>-<HHMM>
stable-20270102-3-0-0-c315985-1100
```

La fecha y la hora son locales. `--slug` sustituye la parte del commit y conserva la versión. El actualizador
compara primero la versión en el canal estable y la fecha en canary, donde cualquier prelanzamiento cuenta como más
nuevo que una compilación estable.

## Instaladores locales

Tras compilar solo se conservan el `.exe` y el `.msi` más recientes en `target/release/bundle/`. También se borran
salidas obsoletas e intermedios de Tauri. Una publicación borra además los binarios de `dist/bin` que no regeneró.
Usa `bun run installers:prune --dry-run` para ver qué se borraría.

Para probar sin publicar:

```sh
bun run tauri:sidecars
bun run tauri:build
```

## Requisitos

- GitHub CLI con sesión iniciada: `winget install GitHub.cli` y `gh auth login`.
- Los remotos `origin` y `local-audit` configurados.

Sin `gh`, `release:canary` solo sincroniza el código. `release:stable` sigue subiendo la versión y la etiqueta, y
la publicación queda en manos de GitHub Actions.

## GitHub Actions

`.github/workflows/channels.yml`:

- Cada subida a `canary` o `main` ejecuta la validación y `cargo test --workspace`.
- Una etiqueta `stable-*` o `canary-*` compila y publica los instaladores. Antes comprueba que los manifiestos
  coincidan y que la versión sea nueva.
- La ejecución manual acepta `channel` y `publish_release`. Sube antes la versión con `bun run version:bump`.
- Los archivos de Piper se restauran desde el release `vendor-assets`.
- El ffmpeg ligero viene de Git LFS (`apps/tauri-desktop/src-tauri/resources/ffmpeg.exe`). `bun run tauri:sidecars`
  lo copia sobre `packages/server/vendor/ffmpeg.exe`.

`.github/workflows/ci.yml` revisa los pull requests y las subidas a `main`.

Secretos opcionales: `TAURI_SIGNING_PRIVATE_KEY` y `TAURI_SIGNING_KEY_PASSWORD`.

## Protección recomendada para `main`

Exige las comprobaciones de estado, impide subidas forzadas y borrados, y permite que la cuenta que publica pueda
subir la fusión. `canary` no necesita protección.

## Solución de problemas

| Problema | Solución |
| --- | --- |
| Falla la validación | Corrige los errores, confirma y repite |
| `canary has uncommitted changes` | Confirma o guarda los cambios |
| `origin/main has commits missing from local main` | Integra esos commits en `canary` y actualiza `main` local |
| Falla `git push` | Revisa el acceso al remoto y repite |
| No se encuentran instaladores | Revisa la salida de `tauri:sidecars` y `tauri:build` |
| CI rechaza la versión | Ejecuta `bun scripts/release-version.ts check` |
