#!/usr/bin/env bash
# .drawio を、同じディレクトリの <名前>-drawio.svg にする（業務フローは draw.io へ移行中）。
# 使い方: scripts/render-drawio.sh file.drawio [file2.drawio ...]
# draw.io Desktop の CLI で手元変換する。外部の変換サーバーには送らない。
# 画面の無いマシンでは xvfb-run を使う。
set -euo pipefail

if [[ $# -eq 0 ]]; then
  echo "使い方: scripts/render-drawio.sh file.drawio [file2.drawio ...]" >&2
  exit 1
fi

if ! command -v drawio >/dev/null 2>&1; then
  echo "drawio がありません。draw.io Desktop を入れてから再実行してください。" >&2
  exit 1
fi

run=(drawio)
if [[ -z "${DISPLAY:-}" ]] && command -v xvfb-run >/dev/null 2>&1; then
  run=(xvfb-run -a drawio)
fi

for file in "$@"; do
  if [[ ! -f "$file" ]]; then
    echo "ファイルがありません: $file" >&2
    exit 1
  fi
  svg="${file%.drawio}-drawio.svg"
  # 文字はフォントを埋め込まず、色はライト固定にする（ダークモードで色が反転しないため）。
  "${run[@]}" --export --format svg --theme light --embed-svg-fonts false \
    --output "$svg" "$file" --no-sandbox --disable-gpu >/dev/null 2>&1
  if [[ ! -s "$svg" ]]; then
    echo "SVG にできませんでした: $file" >&2
    exit 1
  fi
  echo "$svg"
done
