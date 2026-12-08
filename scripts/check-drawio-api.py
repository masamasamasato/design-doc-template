#!/usr/bin/env python3
"""API の処理フロー図（apis/*/flow.drawio）の文言を、XML だけで検証する。

NG（終了コード 1）:
- 箱の2行目が、直下のブロックの文と同じ
- 矢印ラベルが単語の途中で改行されている（「で」と「ない」の間など）
- 「例：」の直後に空白がある
- 手順名（番号付きの箱の1行目）が、同じフォルダの処理詳細の見出しと完全一致しない

警告（終了コードは変えない）:
- 見出しの下の説明文と同じ語句が、箱やブロックに再び出てくる

座標は XML の mxGeometry だけを使う。draw.io の描画はしない。標準ライブラリだけを使う。

使い方:
  python3 scripts/check-drawio-api.py [file.drawio ...]
  ファイルを省くと、git が管理する apis/*/flow.drawio をすべて見る。
"""

from __future__ import annotations

import html
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MAIN_BOX = "arcSize=24;"


def plain(value: str | None) -> str:
    v = html.unescape(value or "")
    v = re.sub(r"<br\s*/?>", "\n", v)
    v = re.sub(r"<[^>]+>", "", v)
    return v


def norm(s: str) -> str:
    return re.sub(r"\s+", "", s)


def geo(c: ET.Element) -> tuple[float, float, float, float]:
    g = c.find("mxGeometry")
    if g is None:
        return 0.0, 0.0, 0.0, 0.0
    return tuple(float(g.get(k, 0)) for k in ("x", "y", "width", "height"))  # type: ignore[return-value]


def tracked() -> list[Path]:
    out = subprocess.run(
        ["git", "-c", "core.quotepath=false", "ls-files", "apis/*/flow.drawio"],
        cwd=ROOT, check=True, capture_output=True, text=True,
    ).stdout
    return [ROOT / line for line in out.splitlines() if line]


def rel(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(ROOT))
    except ValueError:
        return str(path)


def load(path: Path):
    root = ET.parse(path).getroot()
    cells = {c.get("id"): c for c in root.iter("mxCell")}
    boxes = {}
    for i, c in cells.items():
        if c.get("vertex") != "1" or i == "canvas-bg" or c.get("parent") != "1":
            continue
        if i.startswith(("header", "legend")):
            continue
        x, y, w, h = geo(c)
        boxes[i] = (x, y, x + w, y + h)
    return cells, boxes


def check_example_space(cells) -> list[str]:
    bad = []
    for i, c in cells.items():
        if c.get("vertex") != "1" and c.get("edge") != "1":
            continue
        text = plain(c.get("value"))
        if re.search(r"例[:：][ \u00a0]", text):
            bad.append(f"{i}：「例：」の直後に空白がある")
    return bad


def check_line2_dup(cells, boxes) -> list[str]:
    bad = []
    mains = [i for i in boxes if MAIN_BOX in (cells[i].get("style") or "")]
    for bid in mains:
        parts = [x.strip() for x in plain(cells[bid].get("value")).split("\n") if x.strip()]
        if len(parts) < 2:
            continue
        sub = norm("".join(parts[1:]))
        bx = boxes[bid]
        below = []
        for oid, ob in boxes.items():
            if oid == bid or oid in mains:
                continue
            if abs(ob[0] - bx[0]) > 1 or abs(ob[2] - bx[2]) > 1:
                continue
            gap = ob[1] - bx[3]
            if 0 <= gap <= 12:
                below.append((ob[1], oid))
        if not below:
            continue
        oid = min(below)[1]
        olines = [x.strip() for x in plain(cells[oid].get("value")).split("\n") if x.strip()]
        if olines and olines[0].startswith("["):
            olines = olines[1:]
        body = norm("".join(olines))
        if sub and body and sub == body:
            bad.append(f"{bid}：2行目「{''.join(parts[1:])}」が直下の {oid} と同じ")
    return bad


def check_label_break(cells) -> list[str]:
    bad = []
    for i, c in cells.items():
        if c.get("edge") != "1":
            continue
        v = plain(c.get("value"))
        if "\n" not in v:
            continue
        lines = [x.strip() for x in v.split("\n") if x.strip()]
        for a, b in zip(lines, lines[1:]):
            if ((a.endswith("で") and b.startswith("ない")) or (a.endswith("し") and b.startswith("ない"))
                    or (a.endswith("て") and b.startswith("いない"))):
                bad.append(f"{i}：矢印ラベル「{a}／{b}」が単語の途中で改行されている")
    return bad


def headings(folder: Path) -> tuple[dict[str, str], str]:
    for name in ("処理詳細.md", "README.md"):
        p = folder / name
        if not p.is_file():
            continue
        heads = re.findall(r"^### (\d+\. .+)$", p.read_text(encoding="utf-8"), re.M)
        if heads:
            bynum = {}
            for h in heads:
                bynum.setdefault(h.split(".", 1)[0], h.strip())
            return bynum, name
    return {}, ""


def check_step_names(path: Path, cells, boxes) -> list[str]:
    bad = []
    bynum, src = headings(path.parent)
    if not bynum:
        return [f"同じフォルダの処理詳細に「### N.」の見出しがない"]
    for bid in boxes:
        if MAIN_BOX not in (cells[bid].get("style") or ""):
            continue
        raw = html.unescape(cells[bid].get("value") or "")
        if raw.startswith("["):
            continue
        l1 = re.sub(r"<[^>]+>", "", re.split(r"<br\s*/?>", raw, maxsplit=1)[0]).strip()
        m = re.match(r"^(\d+)\.", l1)
        if not m:
            continue
        expect = bynum.get(m.group(1))
        if expect is None:
            bad.append(f"{bid}：「{l1}」に対応する見出しが {src} にない")
        elif l1 != expect:
            bad.append(f"{bid}：手順名「{l1}」が {src} の見出し「{expect}」と違う")
    return bad


def warnings_header(cells, boxes) -> list[str]:
    if "header-sub" not in cells:
        return []
    sub = plain(cells["header-sub"].get("value"))
    phrases = []
    for sent in re.split(r"[。]", sub):
        sent = sent.strip()
        if len(norm(sent)) >= 8:
            phrases.append(sent)
        for part in re.split(r"[、]", sent):
            part = part.strip()
            if len(norm(part)) >= 8:
                phrases.append(part)
    seen, uniq = set(), []
    for ph in phrases:
        k = norm(ph)
        if k not in seen:
            seen.add(k)
            uniq.append(ph)
    warns = []
    for bid in boxes:
        text = norm(plain(cells[bid].get("value")))
        for ph in uniq:
            if norm(ph) and norm(ph) in text:
                warns.append(f"{bid}：見出しの説明文と同じ語句「{ph}」")
    return warns


def check_file(path: Path) -> tuple[list[str], list[str]]:
    cells, boxes = load(path)
    bad = []
    bad += check_line2_dup(cells, boxes)
    bad += check_label_break(cells)
    bad += check_example_space(cells)
    bad += check_step_names(path, cells, boxes)
    return bad, warnings_header(cells, boxes)


def main(argv: list[str]) -> int:
    files = [Path(a) for a in argv] if argv else tracked()
    if not files:
        print("apis/*/flow.drawio がありません")
        return 0
    failed = 0
    for path in files:
        bad, warns = check_file(path)
        name = rel(path)
        if bad:
            failed += len(bad)
            print(f"NG  {name}: {len(bad)}件")
            for b in bad:
                print(f"    {b}")
        else:
            print(f"OK  {name}")
        for w in warns:
            print(f"WARN  {name}: {w}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
