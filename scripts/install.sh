#!/bin/sh
# Install the latest tergen release.
#   curl -fsSL https://raw.githubusercontent.com/SaimumIslam/tergen/main/scripts/install.sh | sh
# macOS: copies tergen.app to /Applications (or ~/Applications) and links
#        `tergen` into ~/.local/bin. Prefer `brew install --cask tergen` if you use Homebrew.
# Linux: installs the AppImage as ~/.local/bin/tergen (use the .deb on Debian/Ubuntu
#        if you want it managed by apt).
# Windows: download the installer from the releases page instead.
# TERGEN_VERSION=1.0.0 pins a version.
set -eu

repo="SaimumIslam/tergen"
bin_dir="${HOME}/.local/bin"

say() { printf '%s\n' "$*"; }
fail() { printf 'tergen install: %s\n' "$*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "needs $1"; }

need curl
if [ -n "${TERGEN_VERSION:-}" ]; then
  version="${TERGEN_VERSION#v}"
else
  version="$(curl -fsSL "https://api.github.com/repos/${repo}/releases/latest" |
    sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p' | head -n1)"
  [ -n "$version" ] || fail "couldn't find the latest release"
fi
base="https://github.com/${repo}/releases/download/v${version}"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM
mkdir -p "$bin_dir"

case "$(uname -s)" in
  Darwin)
    case "$(uname -m)" in arm64) arch=aarch64 ;; *) arch=x64 ;; esac
    dmg="tergen_${version}_${arch}.dmg"
    say "Downloading tergen ${version} (${arch})…"
    curl -fL --progress-bar "$base/$dmg" -o "$tmp/$dmg"
    mnt="$tmp/mnt"
    hdiutil attach -nobrowse -quiet -mountpoint "$mnt" "$tmp/$dmg"
    dest=/Applications
    [ -w "$dest" ] || dest="${HOME}/Applications"
    mkdir -p "$dest"
    rm -rf "$dest/tergen.app"
    cp -R "$mnt/tergen.app" "$dest/"
    hdiutil detach -quiet "$mnt"
    ln -sf "$dest/tergen.app/Contents/MacOS/tergen" "$bin_dir/tergen"
    say "Installed $dest/tergen.app"
    ;;
  Linux)
    case "$(uname -m)" in x86_64 | amd64) arch=amd64 ;; *) fail "no Linux build for $(uname -m) yet" ;; esac
    file="tergen_${version}_${arch}.AppImage"
    say "Downloading tergen ${version}…"
    curl -fL --progress-bar "$base/$file" -o "$tmp/tergen"
    chmod +x "$tmp/tergen"
    mv "$tmp/tergen" "$bin_dir/tergen"
    say "Installed $bin_dir/tergen"
    ;;
  *)
    fail "unsupported system; download an installer from https://github.com/${repo}/releases"
    ;;
esac

case ":${PATH}:" in
  *":${bin_dir}:"*) say "Run: tergen [folder]" ;;
  *) say "Add ${bin_dir} to PATH, then run: tergen [folder]" ;;
esac
