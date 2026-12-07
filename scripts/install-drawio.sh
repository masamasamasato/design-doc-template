#!/usr/bin/env bash
# draw.io Desktop（CLI で SVG に変換するため）を入れる。Debian / Ubuntu の amd64 用。
# 落とすのは変換ツールだけです。図の中身は送りません。
set -euo pipefail

VERSION="32.8.0"
URL="https://github.com/jgraph/drawio-desktop/releases/download/v${VERSION}/drawio-amd64-${VERSION}.deb"
SHA256="4c1b6a9a6c9faf6659c856aec830685e7ee0c95ebe2ed22896babe49c1ca468e"

if command -v drawio >/dev/null 2>&1; then
  echo "drawio は既にあります: $(command -v drawio)"
  exit 0
fi

tmp="$(mktemp --suffix=.deb)"
trap 'rm -f "$tmp"' EXIT
curl -fsSL "$URL" -o "$tmp"
echo "${SHA256}  ${tmp}" | sha256sum -c -
sudo apt-get install -y "$tmp"
