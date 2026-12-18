# @afklivedesk/server

## 0.6.0

### Minor Changes

- Identidad AFK LiveDesk: el monorepo, los paquetes, el CLI (`afklivedesk`), los sidecars
  (`afklivedesk-server`, `afklivedesk-native`) y todos los identificadores pasan a la marca
  propia. Cambios deBreaking para consumidores de la librería: el paquete npm pasa a llamarse
  `afklivedesk`, los subpaths de exports son `afklivedesk/core`, `afklivedesk/contracts`,
  `afklivedesk/client`, `afklivedesk/testing`, `afklivedesk/bun`, `afklivedesk/node`, y el
  bundle del cliente se sirve en `/afklivedesk.js`.
- Migración de datos: el directorio de datos por defecto pasa de `~/.tiklive` a `~/.afklivedesk`
  (se mueve automáticamente la primera vez). En la app de escritorio,
  `%APPDATA%\app.tiklive.desktop` se renombra a `%APPDATA%\app.afklivedesk.desktop`.
- Variables de entorno renombradas: cualquier `TIKLIVE_*` ahora es `AFKLIVEDESK_*`
  (`AFKLIVEDESK_PORT`, `AFKLIVEDESK_TOKEN`, `AFKLIVEDESK_DATA_DIR`, `AFKLIVEDESK_SIDECAR`,
  `AFKLIVEDESK_READY_PORT`, etc.).
