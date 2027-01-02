# Puntos de espectadores

Los espectadores de tu canal de TikTok acumulan puntos por participar. Los puntos están siempre activos y se
conservan de un directo a otro. Los eventos reales de Twitch, Kick y YouTube no suman puntos.

## Cómo se ganan

| Acción | Valor por defecto | Ajuste |
| --- | --- | --- |
| Mensaje de chat | 1 punto, como máximo una vez cada 60 s por espectador | `perMessage`, `messageCooldownSeconds` |
| Regalo | 10 puntos por moneda, una vez al terminar el combo | `perCoin` |
| Likes | 1 punto cada 20 likes acumulados | `likesPerPoint` |
| Seguir | 50 puntos | `perFollow` |
| Compartir | 20 puntos | `perShare` |
| Suscribirse | 200 puntos | `perSubscribe` |
| Entrar | 0 puntos | `perJoin` |

- Solo cuentan los eventos recibidos mientras AFK Live Desk está conectado.
- Las preguntas y los emotes no suman. Se omiten los espectadores sin identificador.
- Los eventos de prueba del panel también pueden sumar puntos si hay un canal de TikTok configurado.
- Los valores son enteros no negativos. Un cambio se aplica desde ese momento.

## Mostrarlos en OBS

En **OBS Studio → Ranking**, elige **Puntos** en **Qué se ordena**, o usa esta URL:

```text
http://127.0.0.1:8090/overlays/leaderboard.html?username=tuusuario&metric=points&limit=5
```

El ranking se actualiza cada 5 segundos. Consulta las demás opciones en [Ranking](./overlays.md#ranking).

## Administrarlos con la API

El panel no tiene una pantalla de puntos. Usa la [API REST](../PROTOCOL.md#api-rest), que funciona aunque no haya
una sesión activa. Los ejemplos usan el puerto del servidor de línea de comandos.

```sh
# Consultar el ranking
curl "http://127.0.0.1:8080/api/sessions/tuusuario/points?limit=10"

# Sumar 100 puntos a un espectador
curl -X PATCH -H "content-type: application/json" -d '{"delta": 100}' \
  "http://127.0.0.1:8080/api/sessions/tuusuario/points/123456789"

# Poner todos los puntos en cero
curl -X DELETE "http://127.0.0.1:8080/api/sessions/tuusuario/points"
```

`PUT /api/sessions/:username/points/settings` cambia los valores y requiere el objeto completo.

## Dónde se guardan

Cada canal tiene un archivo `points/<canal>.json` en la carpeta de datos. Se escribe aproximadamente cada 5
segundos y al detener el servidor; los cambios hechos por la API se escriben al momento. Si un archivo está dañado,
se aparta como `<canal>.json.broken-<fecha>` y ese canal empieza de cero.
