# Release runbook

> For maintainers. Using AFK Live Desk? See [docs/user](../user/).

AFK Live Desk ships as a Tauri v2 desktop installer for Windows (NSIS `.exe` and MSI `.msi`).
Releases use a dual-channel workflow with GitHub Actions and the local `scripts/release-channel.ts` helper.

## Code vs binaries

- **Git (`canary` / `main`):** source, tests and configuration only. Installers stay out of Git; `.gitignore`
  blocks `target/`, `src-tauri/binaries/*.exe`, `*.msi` and bundle output.
- **GitHub Releases:** host the NSIS and MSI installers. They are uploaded only when a release is explicitly
  requested (`--release` locally, a `stable-*` or `canary-*` tag, or a manual workflow dispatch).

## Release naming contract

Every release tag follows:

```text
<channel>-<YYYYMMDD>-<update-slug>-<HHMM>
```

- `<channel>` is `canary` or `stable`.
- `<YYYYMMDD>` and `<HHMM>` are the local date and time when the tag is created.
- `<update-slug>` is a lowercase slug (`[a-z0-9]+(?:-[a-z0-9]+)*`). By default it is
  `<package-version>-<short-commit>`, for example `1-2-0-c315985`. `--slug <slug>` replaces the commit part; the version prefix always stays.
- Example: `canary-20261223-1-2-0-c315985-1045` or `stable-20261223-1-2-0-c315985-1100`.

The updater accepts these tags and keeps recognizing legacy `v*` stable and timestamp/run-number canary
releases. For stable contract tags whose slug starts with `major-minor-patch`, the updater compares that semver
first and then the timestamp; canary compares timestamps and always counts as newer than a stable build.

## Version bump

Every run that publishes installers raises the project version first: `release:canary`, `release:stable`,
`--release` and `promote:stable --tag` (a `stable-*` tag starts the CI release). Plain `sync:canary`,
`promote:stable` and `tauri:build` keep the current version.

- The patch number goes up by default (`2.1.1` → `2.1.2`). Use `--bump minor`, `--bump major` or `--bump 3.1.0`.
  The bump starts from the highest of the current version and the versions in existing release tags.
- `scripts/release-version.ts` writes it to the root, app and package `package.json` files,
  `apps/tauri-desktop/src-tauri/tauri.conf.json`, `bun.lock`, `Cargo.toml` and `Cargo.lock`.
- The script commits only those files on `canary` as `chore(release): bump version to <x.y.z>` and pushes that
  commit before building. For stable, the commit is made on `canary` and then merged into `main`.
- Add `--dry-run` to any release command to see the plan without changing anything.
- GitHub Actions refuses to publish when the manifests disagree, when the tag slug doesn't start with the
  version, or when another release tag already has that version or a newer one. Before a manual tag or
  dispatch, run `bun run version:bump`, commit and push.

## Local installer retention

After a successful `bun run tauri:build` or local release build, only the newest `.exe` and `.msi` remain.
The same step deletes obsolete `tiklive*` and `native-desktop` outputs, `target/installer-stage`, Tauri's
`nsis`/`wix` intermediates and any stale `target/release/SHA256SUMS.txt`. A release also deletes standalone
binaries in `dist/bin` that it didn't rebuild. The Cargo cache and the current binaries stay.
Run `bun run installers:prune` by hand, or add `--dry-run` to preview it.

## Channels

### `canary` - development channel

- Default working branch for ongoing development.
- Every push runs lightweight CI only (typecheck, Bun tests, Node tests, Cargo tests); no installer build.
- Publishing a canary pre-release is opt-in via `--release` locally or a `canary-*` tag / manual dispatch.
- Pre-release installers are tagged `canary-<YYYYMMDD>-<update-slug>-<HHMM>` and marked `prerelease`.

### `main` - stable channel

- Protected branch that receives promotions from `canary` via `promote:stable`.
- An official GitHub Release is built and published only on an explicit `stable-*` tag, local `--release`, or
  manual dispatch with `publish_release`.
- Stable installers are tagged `stable-<YYYYMMDD>-<update-slug>-<HHMM>` and published as latest.

## Daily workflow

### 1. Development on `canary`

```bash
# Make changes and commit locally
git add -A && git commit -m "feat: new feature"

# Validate + push code to canary (origin + local-audit if configured). No binaries.
bun run sync:canary
```

`sync:canary` runs `typecheck`, `test` (Bun), `test:node`, then pushes `canary` to the configured remotes.

### 2. Promote to stable

```bash
# Verify canary is clean, bump the version, merge to main, tag, push, and return to canary.
bun run promote:stable --tag --message "Release notes here"
```

This:

1. Verifies `canary` has no uncommitted changes.
2. Runs the validation suite on `canary`. With `--tag`, commits a version bump and pushes `canary`.
3. Switches to `main` and merges `canary` into `main` with `--no-ff`.
4. Creates the annotated tag `stable-<YYYYMMDD>-<update-slug>-<HHMM>` with the optional message.
5. Pushes `main` and tags to the configured remotes.
6. Returns to `canary`.

## Publishing installers locally (`--release`)

By default `sync:canary` and `promote:stable` only move code. `promote:stable --tag` pushes a `stable-*` tag,
which makes GitHub Actions publish installers. Add `--release` to build the Windows installers
with Tauri and publish them through the GitHub CLI.

```bash
bun run release:canary
# == bun scripts/release-channel.ts sync:canary --release

bun run release:stable
# == bun scripts/release-channel.ts promote:stable --tag --release
```

Both commands write the matching tag into the server build info, build sidecars and installers, create
`SHA256SUMS.txt` in a temporary directory (never in the repository root), and publish the installers plus the
checksum manifest as a GitHub release. `--release` implies `--tag` for stable. Use `--slug <slug>` on either
command to set a custom update slug.

Publishing from Windows needs the GitHub CLI:

```powershell
winget install GitHub.cli   # once
gh auth login               # sign in with your GitHub account
```

If `gh` is missing or unauthenticated, the script warns and skips local publishing without breaking the branch
sync. `release:canary` then leaves the version alone; `release:stable` still bumps it because its tag starts the
CI release. Re-run the command once `gh` is ready.

## GitHub Actions (`.github/workflows/channels.yml`)

- **Push to `canary` or `main`, or any release tag:** `bun install --frozen-lockfile`, `bun run typecheck`,
  `bun run test`, `bun run test:node`, and `cargo test --workspace` on Windows. No installer build.
- **Push of a `stable-*` tag:** build sidecars and NSIS/MSI installers, then publish an official GitHub Release.
- **Push of a `canary-*` tag:** build sidecars and installers, then publish a GitHub Pre-release.
- **Manual dispatch:** choose `channel` (`canary` or `main`) and `publish_release`. When no tag ref exists,
  the workflow computes the same `<channel>-<YYYYMMDD>-<update-slug>-<HHMM>` tag from the package version,
  short commit and local workflow time before building.
- `.github/workflows/ci.yml` also runs pull-request typecheck, lint, both test suites and client build.

## Commands reference

| Command                        | Description                                                                        |
| ------------------------------ | ---------------------------------------------------------------------------------- |
| `bun run sync:canary`          | Validate and push `canary` to configured remotes. No binaries.                     |
| `bun run release:canary`       | `sync:canary` plus build installers and publish a canary Pre-release.              |
| `bun run promote:stable`       | Validate, merge `canary` into `main` with `--no-ff`, push, and return to `canary`. |
| `bun run promote:stable --tag` | Same plus a version bump and a `stable-*` tag.                                     |
| `bun run release:stable`       | Promote and tag plus build installers and publish the official latest release.     |
| `--slug <slug>`                | Custom update slug after the version prefix.                                       |
| `--bump <bump>`                | `patch` (default), `minor`, `major` or an explicit version.                        |
| `--dry-run`                    | Show what a release command would do.                                              |
| `bun run version:bump`         | Write the next version to every manifest without committing.                       |
| `bun run installers:prune`     | Delete superseded local installers and stale build outputs.                        |

## Branch protection (configure on GitHub)

For `main`:

- Require status checks before merging (the `validate` job).
- Require branches to be up to date before merging.
- Include administrators.
- Restrict pushes to `main`.
- Allow force pushes: off.
- Allow deletions: off.

For `canary`: no protection is required; `sync:canary` pushes directly.

## Remotes

The helper pushes to `origin` and, when present, `local-audit`. Configure both before running release commands.

## Testing a desktop build without releasing

```sh
bun run tauri:sidecars   # compiles server and native sidecars into src-tauri/binaries/
bun run tauri:build      # NSIS + MSI under target/release/bundle/
```

## Secrets in GitHub repository settings

| Secret                       | Purpose                      |
| ---------------------------- | ---------------------------- |
| `TAURI_SIGNING_PRIVATE_KEY`  | Optional Tauri signing key   |
| `TAURI_SIGNING_KEY_PASSWORD` | Password for the signing key |

## Troubleshooting

| Issue                                               | Resolution                                                                   |
| --------------------------------------------------- | ---------------------------------------------------------------------------- |
| `sync:canary` fails validation                      | Fix tests or type errors, commit, and retry.                                 |
| `promote:stable` reports canary not clean           | Commit or stash changes on `canary`, then retry.                             |
| `--release` reports `gh` missing or unauthenticated | Install `gh` and run `gh auth login`; branch sync already completed.         |
| `--release` finds no installers                     | Ensure `tauri:sidecars` and `tauri:build` succeeded and check bundle output. |
| Release tag already exists                          | Delete the existing release/tag on GitHub or pass a new `--slug`.            |
| GitHub Actions build fails                          | Check logs for sidecar or Rust build errors.                                 |
