#!/usr/bin/env python3
"""draw.io の業務フローで、本体の箱の1行目が1行に収まるかを見る。

- 対象は、リポジトリにある .drawio の本体の箱（白い角丸の箱）。情報ブロック・吹き出し・点線メモは見ない。
- 1行目に明示の改行（<br>）があるか、12px での文字幅が箱の幅から左右8pxを除いた幅（幅190pxの箱なら174px）を超えると失敗する。

使い方:
  python3 scripts/check-drawio-line1.py [file.drawio ...]
  ファイルを省くと、git が管理する .drawio をすべて見る。
"""

from __future__ import annotations

import html
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
MAIN_BOX = "arcSize=24;"
SUB_START = '<br><span style="font-size:10px;">'


def font():
    from PIL import ImageFont

    return ImageFont.truetype(FONT, 12 * 10, index=0)  # JP


def width(f, text: str) -> float:
    return f.getlength(text) / 10


def tracked_drawio() -> list[Path]:
    out = subprocess.run(
        ["git", "-c", "core.quotepath=false", "ls-files", "*.drawio"],
        cwd=ROOT, check=True, capture_output=True, text=True,
    ).stdout
    return [ROOT / line for line in out.splitlines() if line]


def check_file(path: Path, f) -> tuple[int, list[str]]:
    root = ET.parse(path).getroot()
    total = 0
    bad: list[str] = []
    for c in root.iter("mxCell"):
        if c.get("vertex") != "1" or MAIN_BOX not in (c.get("style") or ""):
            continue
        v = html.unescape(c.get("value") or "")
        if not v.strip():
            continue
        total += 1
        g = c.find("mxGeometry")
        boxw = float(g.get("width") or 0)
        lim = boxw - 16
        line1 = v.split(SUB_START, 1)[0]
        plain = re.sub(r"<[^>]+>", "", line1)
        w = width(f, plain)
        if "<br>" in line1 or w > lim:
            why = "明示の改行" if "<br>" in line1 else f"幅{w:.0f}px（上限{lim:.0f}px）"
            bad.append(f'{c.get("id")}: 「{line1.replace("<br>", "／")}」（{why}）')
    return total, bad


def main(argv: list[str]) -> int:
    files = [Path(a) for a in argv] if argv else tracked_drawio()
    if not files:
        print(".drawio がありません")
        return 0
    f = font()
    failed = 0
    for path in files:
        total, bad = check_file(path, f)
        rel = path.relative_to(ROOT) if path.is_absolute() and ROOT in path.parents else path
        if bad:
            failed += len(bad)
            print(f"NG  {rel}: 本体{total}個 折り返し{len(bad)}個")
            for b in bad:
                print(f"    {b}")
        else:
            print(f"OK  {rel}: 本体{total}個 折り返し0個")
    if failed:
        print(f"本体の箱の1行目が折り返されています: {failed}個。1行目は1行に収めます。収まらないときは、1行目を短くして2行目へ移すか、APIの処理フロー図では箱を広げてください。")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
