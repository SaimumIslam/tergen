# Homebrew cask for tergen. This repository doubles as its own tap:
#   brew tap SaimumIslam/tergen https://github.com/SaimumIslam/tergen
# `.github/workflows/homebrew.yml` fills in version and checksums when a
# release is published.
cask "tergen" do
  arch arm: "aarch64", intel: "x64"

  version "0.3.0"
  sha256 arm:   "d0b45c713ce311bc7f86aecf929a00943cdb8f4a98b1f95271a0ec0bbcfe2cd7",
         intel: "88ed62bb638039cc0c1b14de0dbd8b0e6b6bc59e2a553cc17c3f8ccb66c5992f"

  url "https://github.com/SaimumIslam/tergen/releases/download/v#{version}/tergen_#{version}_#{arch}.dmg"
  name "tergen"
  desc "Minimal workspace for terminal coding agents"
  homepage "https://github.com/SaimumIslam/tergen"

  livecheck do
    url :url
    strategy :github_latest
  end

  auto_updates true
  depends_on macos: ">= :ventura"

  app "tergen.app"
  binary "#{appdir}/tergen.app/Contents/MacOS/tergen"

  zap trash: [
    "~/Library/Application Support/dev.tergen.app",
    "~/Library/Caches/dev.tergen.app",
    "~/Library/Logs/dev.tergen.app",
    "~/Library/Preferences/dev.tergen.app.plist",
    "~/Library/Saved Application State/dev.tergen.app.savedState",
  ]
end
