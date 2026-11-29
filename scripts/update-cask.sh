#!/usr/bin/env bash
# Fill Casks/tergen.rb with a published release's version and
# DMG checksums. Usage: scripts/update-cask.sh 1.0.0
set -euo pipefail
version="${1:?version, e.g. 1.0.0}"
base="https://github.com/SaimumIslam/tergen/releases/download/v${version}"
sum() { curl -fsSL "$base/tergen_${version}_$1.dmg" | shasum -a 256 | cut -d' ' -f1; }
arm="$(sum aarch64)"
intel="$(sum x64)"
cask="$(dirname "$0")/../Casks/tergen.rb"
sed -i.bak -E \
  -e "s/^  version \".*\"/  version \"${version}\"/" \
  -e "s/^  sha256 arm:   \"[^\"]*\"/  sha256 arm:   \"${arm}\"/" \
  -e "s/^( +)intel: \"[^\"]*\"/\1intel: \"${intel}\"/" \
  "$cask"
rm -f "$cask.bak"
echo "updated $cask (arm $arm, intel $intel)"
