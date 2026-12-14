#!/bin/sh
set -eu

target=$1
version=${target##*-}
os=$(go env GOHOSTOS)
arch=$(go env GOHOSTARCH)
case "$os-$arch" in
  darwin-amd64) checksum=dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709 ;;
  darwin-arm64) checksum=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
  linux-amd64) checksum=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  linux-arm64) checksum=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
  *) echo "Unsupported Gitleaks platform $os-$arch" >&2; exit 1 ;;
esac
if [ "$arch" = amd64 ]; then
  arch=x64
fi

mkdir -p .tools
temp=$(mktemp -d .tools/download.XXXXXX)
trap 'rm -rf "$temp"' EXIT
curl -fsSL --retry 2 -o "$temp/release.tar.gz" \
  "https://github.com/gitleaks/gitleaks/releases/download/v$version/gitleaks_${version}_${os}_${arch}.tar.gz"
if command -v sha256sum >/dev/null; then
  printf '%s  %s\n' "$checksum" "$temp/release.tar.gz" | sha256sum -c -
else
  printf '%s  %s\n' "$checksum" "$temp/release.tar.gz" | shasum -a 256 -c -
fi

tar -xzf "$temp/release.tar.gz" -C "$temp" gitleaks
mv "$temp/gitleaks" "$target"
