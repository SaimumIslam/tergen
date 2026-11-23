# Homebrew cask for tergen. Lives in a tap (e.g. SaimumIslam/homebrew-tap,
# Casks/tergen.rb); `scripts/update-cask.sh <version>` fills in version and
# checksums from a published release.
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
