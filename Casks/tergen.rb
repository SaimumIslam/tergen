# Homebrew cask for tergen. This repository doubles as its own tap:
#   brew tap SaimumIslam/tergen https://github.com/SaimumIslam/tergen
# `.github/workflows/homebrew.yml` fills in version and checksums when a
# release is published.
cask "tergen" do
  arch arm: "aarch64", intel: "x64"

  version "0.1.0"
  sha256 arm:   "REPLACE_WITH_ARM64_SHA256",
         intel: "REPLACE_WITH_X64_SHA256"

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
