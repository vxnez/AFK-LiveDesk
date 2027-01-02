# afklivedesk-native

Motor opcional en Rust para el servidor de AFK Live Desk.

- **`tts`**: ejecuta `piper.exe` con cancelación limpia, sin dejar procesos huérfanos.
- **`zip-export` / `zip-import`**: empaqueta respaldos ZIP con validación de rutas y los mismos límites que
  `packages/server/src/multichat/backup.ts`.

Si el binario falta o no arranca, `nativeEngine.ts` usa la implementación en TypeScript.

## Compilar y probar

```sh
bun run native:build    # target/release/
bun run native:test
```

El servidor lo encuentra en `target/release/`, `target/debug/` o `packages/server/bin/`.

## Interfaz de línea de comandos

Códigos de salida: `0` éxito, `1` error de infraestructura (se puede recurrir a TypeScript), `2` error de datos
(debe mostrarse al usuario).

```sh
afklivedesk-native tts --piper piper.exe --model voice.onnx --config voice.onnx.json \
  --espeak-data espeak-ng-data --length-scale 1.000 --output out.wav < text.txt
afklivedesk-native zip-export --bundle backup.tlnb --output backup.zip
afklivedesk-native zip-import --input backup.zip --bundle out.tlnb [--max-entries N] [--max-bytes N]
```

Imprime `{"ok":true,...}` o `{"ok":false,"error":"..."}`. `tts` acepta `--text-file` en lugar de la entrada
estándar.

## Formato TLNB

Contenedor de intercambio implementado en `bundle.rs` y `nativeEngine.ts`, con enteros little-endian:
`"TLNB" | u32 version(1) | u32 count | por entrada: u32 nameLen, nombre UTF-8, u64 dataLen, datos`.

## Variables de entorno

| Variable | Uso |
| --- | --- |
| `AFKLIVEDESK_NATIVE_BIN` | Ruta explícita al binario |
| `AFKLIVEDESK_NATIVE_DISABLED` | `1` o `true` fuerza la implementación en TypeScript |
