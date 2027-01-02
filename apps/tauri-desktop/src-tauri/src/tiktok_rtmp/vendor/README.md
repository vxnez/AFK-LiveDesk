# Recursos externos de tiktok_rtmp

Coloca aquí el recurso de firma para desarrollo y compilaciones empaquetadas:

- `webmssdk.js`: paquete de firma webms de TikTok. Es código propietario de terceros, está excluido de Git y nunca
  debe confirmarse en este repositorio.

Orden de búsqueda de `signer.rs`:

1. Variable `AFKLIVEDESK_WEBMSSDK_PATH` (ruta absoluta).
2. `webmssdk.js` junto al ejecutable (aplicación empaquetada).
3. Esta carpeta `vendor/` (desarrollo).

Contrato esperado (se usa la primera coincidencia):

- `window.byted_acrawler.frontierSign(queryString)` -> cadena u objeto X-Bogus
- `window.byted_acrawler.generateXGnarly(queryString)` -> cadena u objeto X-Gnarly

Si el archivo no cumple el contrato, la firma falla con un error y no se envía tráfico sin firmar. No registres su
contenido ni sus entradas: pueden incluir datos ligados a la sesión de la cuenta.
