class Wisch < Formula
  desc "Markdown-to-PDF CLI tool (wisch)"
  homepage "https://wisch.daugt.com"
  version "0.1.0"
  license "MIT"

  # The matching native package is picked automatically when running
  # `npx -y wisch@0.1.0 mcp ...` from the npm starter; this formula
  # installs the raw binary directly instead.
  #
  # The URLs and SHA-256 checksums below are placeholders. Update them
  # after each release once the release assets exist on GitHub:
  #   https://github.com/daugtcom/wisch/releases/tag/v0.1.0
  # See packaging/README.md for the release checklist.

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/daugtcom/wisch/releases/download/v0.1.0/wisch-darwin-arm64-0.1.0.tar.gz"
      sha256 "PLACEHOLDER_SHA256_DARWIN_ARM64"
    else
      url "https://github.com/daugtcom/wisch/releases/download/v0.1.0/wisch-darwin-x64-0.1.0.tar.gz"
      sha256 "PLACEHOLDER_SHA256_DARWIN_X64"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/daugtcom/wisch/releases/download/v0.1.0/wisch-linux-arm64-0.1.0.tar.gz"
      sha256 "PLACEHOLDER_SHA256_LINUX_ARM64"
    else
      url "https://github.com/daugtcom/wisch/releases/download/v0.1.0/wisch-linux-x64-0.1.0.tar.gz"
      sha256 "PLACEHOLDER_SHA256_LINUX_X64"
    end
  end

  def install
    bin.install "wisch"
  end

  test do
    system bin/"wisch", "--version"
  end
end
