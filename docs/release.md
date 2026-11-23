# Releasing tergen

Push a tag `vX.Y.Z` (matching `version` in `src-tauri/tauri.conf.json` and
`src-tauri/Cargo.toml`). `.github/workflows/release.yml` builds every OS with
`--features updater --config src-tauri/tauri.release.conf.json` and publishes a
**draft** GitHub release with the installers and `latest.json` (the updater
manifest). Check the draft, then publish it: the updater only sees published
releases.

| OS | Artifacts |
|---|---|
| macOS (arm64 + x64) | `.dmg`, `.app.tar.gz` + `.sig` (updater) |
| Linux (x64, built on Ubuntu 22.04) | `.AppImage` (+ `.sig`), `.deb` |
| Windows (x64) | NSIS `-setup.exe` (+ `.sig`), `.msi` |

## One-time setup

Nothing below can be done from the repo; each needs an account or a key you own.

### 1. Updater key (required)

```sh
pnpm tauri signer generate -w ~/.tauri/tergen.key
```

- Repository **variable** `TAURI_UPDATER_PUBKEY`: the public key (contents of `tergen.key.pub`).
  The workflow writes it into `tauri.release.conf.json`; the placeholder in the
  repo is never shipped.
- Secrets `TAURI_SIGNING_PRIVATE_KEY` (contents of `tergen.key`) and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Keep the private key backed up. Losing it means existing installs can't
verify future updates and users must reinstall by hand.

### 2. macOS signing + notarization

Needs an Apple Developer Program membership.

- `APPLE_CERTIFICATE`: base64 of the *Developer ID Application* certificate exported as `.p12`
  (`base64 -i cert.p12 | pbcopy`), and `APPLE_CERTIFICATE_PASSWORD`.
- `APPLE_SIGNING_IDENTITY`: e.g. `Developer ID Application: Your Name (TEAMID)`.
- Notarization with an App Store Connect API key: `APPLE_API_ISSUER`,
  `APPLE_API_KEY` (key id), and `APPLE_API_KEY_PATH`, or switch to
  `APPLE_ID` / `APPLE_PASSWORD` (app-specific) / `APPLE_TEAM_ID`.

Without these the macOS build is unsigned; Gatekeeper blocks it on other machines.

### 3. Windows signing

- `WINDOWS_CERTIFICATE`: base64 of a code-signing `.pfx`, and
  `WINDOWS_CERTIFICATE_PASSWORD`. The workflow imports it and sets the
  thumbprint. EV certificates on hardware tokens / cloud HSMs (Azure Trusted
  Signing, etc.) need a custom `signCommand` in `tauri.release.conf.json`
  instead.

Without it the installer is unsigned and SmartScreen warns.

### 4. Homebrew cask

Create a tap repo `SaimumIslam/homebrew-tap`. After publishing a release:

```sh
scripts/update-cask.sh 1.0.0   # fills version + DMG checksums
cp packaging/homebrew/tergen.rb ../homebrew-tap/Casks/tergen.rb   # commit + push there
```

Users: `brew install --cask SaimumIslam/tap/tergen`. The cask sets
`auto_updates true`, so Homebrew leaves updating to the app.

## Install script

`scripts/install.sh` installs the latest (or `TERGEN_VERSION`) release:
macOS → `tergen.app` in `/Applications` (or `~/Applications`) plus a `tergen`
link in `~/.local/bin`; Linux → the AppImage as `~/.local/bin/tergen`.

```sh
curl -fsSL https://raw.githubusercontent.com/SaimumIslam/tergen/main/scripts/install.sh | sh
```

## Auto-update

Only builds with the `updater` cargo feature update themselves (release
builds). *Help: Check for Updates* checks `latest.json`; *Install and restart*
first closes the project (asking about unsaved files and busy sessions),
downloads, verifies the signature, installs, and restarts. Dev builds, CI
builds and distro packages say "This build doesn't update itself." The `.deb`
is updated by reinstalling the newer package (apt has no feed yet).

## Checklist per release

1. Bump the version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `package.json`.
2. `pnpm check && cargo test --workspace`; CI green, including `perf` and `startup`.
3. Tag and push: `git tag v1.0.0 && git push origin v1.0.0`.
4. Install each artifact on a clean machine (signed? opens? updater from the previous version?).
5. Publish the draft release; update the cask.
