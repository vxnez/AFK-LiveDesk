# afklivedesk

Open-source TikTok LIVE connector and event server. It turns TikTok's LIVE WebSocket into typed JSON events
for stream overlays: chats, gifts, likes, follows, shares, joins, subs and viewer counts. No signing service,
no login, no headless browser.

## Install

```sh
npx afklivedesk                      # run the server; dashboard at http://127.0.0.1:8080/
npm install afklivedesk effect       # as a library (effect is a peer dependency)
```

Open http://127.0.0.1:8080/ and type `demo` as the username to get fake events. Options: `npx afklivedesk --help`.

## Import map

| Import               | What it is                                                  |
| -------------------- | ----------------------------------------------------------- |
| `afklivedesk`            | The server: `Server.layer`, `SessionManager`, `Session`     |
| `afklivedesk/node`       | The server on Node's HTTP server                            |
| `afklivedesk/bun`        | The server on Bun's HTTP server                             |
| `afklivedesk/core`       | The TikTok connector: `LiveConnection`, `TikTokWeb`, errors |
| `afklivedesk/client`     | The `AfkLiveDesk` client, with no runtime dependencies          |
| `afklivedesk/contracts`  | Event and protocol schemas                                  |
| `afklivedesk/testing`    | Fakes for tests                                             |
| `afklivedesk/afklivedesk.js` | The browser client bundle, served at `/afklivedesk.js`          |

Before, these were `@afklivedesk/server` (now `afklivedesk`), `@afklivedesk/server/node` and `@afklivedesk/server/bun`
(now `afklivedesk/node` and `afklivedesk/bun`), `@afklivedesk/core` and `@afklivedesk/core/testing` (now `afklivedesk/core` and
`afklivedesk/testing`), `@afklivedesk/contracts` and `@afklivedesk/client` (now `afklivedesk/contracts` and `afklivedesk/client`).

## Documentation

- [README on GitHub](https://github.com/vxnez/AFK-LiveDesk#readme): overview, quick start, notes
- [Run the server](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/user/server.md): CLI options, tokens, security, embedding
- [Library](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/user/library.md): connector, client, contracts, testing, events
- [Overlays](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/user/overlays.md) and [desktop app](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/user/desktop.md)
- [Wire protocol](https://github.com/vxnez/AFK-LiveDesk/blob/main/docs/PROTOCOL.md)

Licensed under MIT.
