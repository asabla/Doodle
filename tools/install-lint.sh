#!/bin/sh
# Install a reviewed release in this worktree. No global installation or sudo.
set -eu

target=$1
version=${target##*-}
platform=$(go env GOHOSTOS)-$(go env GOHOSTARCH)
name="golangci-lint-$version-$platform"

case "$platform" in
  darwin-amd64) checksum=7710ab59de86192b35ec8426689c2f872a76ee4bd9bb32d1b5250a46bcdbe073 ;;
  darwin-arm64) checksum=8f3104e0d219eab74e020263cc3b7a19f5b8868bbf4778ccce2eaaa86bfe5bcf ;;
  linux-amd64) checksum=9bb2f6f4a1d527a30f4dbf185efcb6435e86578f3bef62eb0a476467ca15e758 ;;
  linux-arm64) checksum=528fd13315d32c624407cbd1f8e0193cbb469c3911ff5c998fbc5a40091e1066 ;;
  *) echo "Install golangci-lint $version at $target for $platform." >&2; exit 1 ;;
esac

mkdir -p .tools
temp=$(mktemp -d .tools/download.XXXXXX)
trap 'rm -rf "$temp"' EXIT
curl -fsSL --retry 2 -o "$temp/lint.tar.gz" \
  "https://github.com/golangci/golangci-lint/releases/download/v$version/$name.tar.gz"

if command -v sha256sum >/dev/null; then
  sha256sum -c <<EOF
$checksum  $temp/lint.tar.gz
EOF
else
  shasum -a 256 -c <<EOF
$checksum  $temp/lint.tar.gz
EOF
fi

tar -xzf "$temp/lint.tar.gz" -C "$temp" "$name/golangci-lint"
mv "$temp/$name/golangci-lint" "$target"
