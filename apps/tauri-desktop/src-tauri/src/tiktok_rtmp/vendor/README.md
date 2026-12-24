# tiktok_rtmp vendor assets

Place the signing asset here for local development and packaged builds:

- `webmssdk.js` — the TikTok webms signing bundle. It is proprietary third-party
  code and is deliberately gitignored; it must never be committed to this repo.

Resolution order used by `signer.rs`:

1. `AFKLIVEDESK_WEBMSSDK_PATH` environment variable (absolute path to the file)
2. `webmssdk.js` next to the running executable (packaged app)
3. this `vendor/` directory (development checkout)

Expected contract (probed by the bridge, first match wins):

- `window.byted_acrawler.frontierSign(queryString)` -> X-Bogus string (or object)
- `window.byted_acrawler.generateXGnarly(queryString)` -> X-Gnarly string (or object)

The signer fails loudly (JS error, never unsigned traffic) when a dropped-in build
does not match this contract. Do not log the file contents or its inputs; they can
embed fingerprint material tied to the account session.
