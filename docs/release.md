# Releasing tergen

Push a tag `vX.Y.Z` (matching `version` in `src-tauri/tauri.conf.json`,
`src-tauri/Cargo.toml` and `package.json`; the workflow checks).
`.github/workflows/release.yml` builds every OS and collects the installers in a
**draft** GitHub release. Check the draft, then publish it: the website's
download buttons, the install script, Homebrew and the updater only see
published releases. Running the workflow by hand drafts a release for the
current version.

The updater key (step 1) is required. The signing secrets (steps 2 and 3) are
optional: without them the installers are still built, but unsigned.

| OS | Artifacts |
|---|---|
| macOS (arm64 + x64) | `.dmg`, `.app.tar.gz` + `.sig` (updater) |
| Linux (x64, built on Ubuntu 22.04) | `.AppImage` (+ `.sig`), `.deb` |
| Windows (x64) | NSIS `-setup.exe` (+ `.sig`), `.msi` |

## One-time setup

Each of these needs an account or a key you own.

### 1. Updater key (for auto-update)

```sh
pnpm tauri signer generate -w ~/.tauri/tergen.key
```

- The public key (contents of `tergen.key.pub`) is committed as
  `plugins.updater.pubkey` in `src-tauri/tauri.release.conf.json`.
- Repository secret `TAURI_SIGNING_PRIVATE_KEY` (contents of `tergen.key`), and
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if the key has a password.
- The release fails if only one of public key and private key is set. With both,
  updater files and `latest.json` (the updater manifest) are produced.

Keep the private key backed up. Losing it means existing installs can't
verify future updates and users must reinstall by hand.

### 2. macOS signing + notarization

Needs an Apple Developer Program membership.

- `APPLE_CERTIFICATE`: base64 of the *Developer ID Application* certificate exported as `.p12`
  (`base64 -i cert.p12 | pbcopy`), and `APPLE_CERTIFICATE_PASSWORD`.
- `APPLE_SIGNING_IDENTITY`: e.g. `Developer ID Application: Your Name (TEAMID)`.
- Notarization with an App Store Connect API key: `APPLE_API_ISSUER`,
  `APPLE_API_KEY` (key id), and `APPLE_API_KEY_P8` (the text of the downloaded
  `.p8` file), or use `APPLE_ID` / `APPLE_PASSWORD` (app-specific) /
  `APPLE_TEAM_ID`.

Without a certificate the macOS build is ad-hoc signed; users must allow it
under *Privacy & Security* on first launch.

### 3. Windows signing

- `WINDOWS_CERTIFICATE`: base64 of a code-signing `.pfx`, and
  `WINDOWS_CERTIFICATE_PASSWORD`. The workflow imports it and sets the
  thumbprint. EV certificates on hardware tokens / cloud HSMs (Azure Trusted
  Signing, etc.) need a custom `signCommand` in `tauri.release.conf.json`
  instead.

Without it the installer is unsigned and SmartScreen warns.

### 4. Homebrew cask

No setup: this repository is its own tap, with the cask in `Casks/tergen.rb`.
Publishing a release runs `.github/workflows/homebrew.yml`, which fills the
version and DMG checksums and commits the file to the default branch.
Pre-releases are skipped. To redo a version, run the workflow by hand
(*Actions → Homebrew*). If the default branch is protected, allow the workflow
to push to it. Pull after a release so your branches get the commit.

Users:

```sh
brew tap SaimumIslam/tergen https://github.com/SaimumIslam/tergen
brew trust --cask saimumislam/tergen/tergen   # Homebrew versions that require it
brew install --cask saimumislam/tergen/tergen
```

The cask sets `auto_updates true`, so Homebrew leaves updating to the app.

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
2. `pnpm check && cargo test --workspace`; run the *CI* workflow by hand; it must be green, including `perf` and `startup`.
3. Tag and push: `git tag v1.0.0 && git push origin v1.0.0`.
4. Install each artifact on a clean machine (signed? opens? updater from the previous version?).
5. Publish the draft release; check that the *Homebrew* workflow passed.
