# -*- coding: utf-8 -*-
"""把 src/render/sprites.ts 的像素矩阵渲染成一张对照表 PNG（美术视觉验收用）。"""
import re
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(r"D:\开发\develop-game")
SRC = (ROOT / "src" / "render" / "sprites.ts").read_text(encoding="utf-8")

COLORS = {
    "k": (12, 10, 14),      # ink
    "s": (27, 24, 31),      # shadow
    "b": (106, 74, 30),     # brassDark
    "B": (176, 125, 43),    # brass
    "L": (229, 185, 92),    # brassLight
    "r": (138, 58, 28),     # rust
    "R": (197, 106, 55),    # rustLight
    "t": (89, 99, 109),     # steel
    "T": (141, 153, 164),   # steelLight
    "p": (232, 220, 192),   # paper
    "d": (163, 36, 42),     # blood
    "o": (255, 212, 121),   # glow
}
BG_A = (34, 37, 42)
BG_B = (44, 48, 54)

# 逐块抓取：`name: [ '行', ... ]`
blocks = re.findall(r"//\s*([^\n]+)\n\s+'?([a-zA-Z-]+)'?:\s*\[((?:\s*'[^']*',?\s*)+)\]", SRC)
if not blocks:
    raise SystemExit("没有解析到任何 sprite 块")

SCALE = 8            # 每个像素 8 屏幕像素
MARGIN = 16
LABEL_H = 22
COLS = 5

cells = []
for comment, name, body in blocks:
    rows = re.findall(r"'([^']*)'", body)
    cells.append((name, rows))

cell_w = SPRITE_W = 16 * SCALE + MARGIN * 2
cell_h = 16 * SCALE + MARGIN * 2 + LABEL_H
cols = min(COLS, len(cells))
rows_count = (len(cells) + cols - 1) // cols
img = Image.new("RGB", (cell_w * cols, cell_h * rows_count), (18, 16, 22))
draw = ImageDraw.Draw(img)

for index, (name, rows) in enumerate(cells):
    cx = (index % cols) * cell_w
    cy = (index // cols) * cell_h
    ox = cx + MARGIN
    oy = cy + MARGIN
    for r, row in enumerate(rows):
        for c, char in enumerate(row):
            if char == ".":
                color = BG_A if (r + c) % 2 == 0 else BG_B
            else:
                color = COLORS[char]
            draw.rectangle(
                (ox + c * SCALE, oy + r * SCALE, ox + c * SCALE + SCALE - 1, oy + r * SCALE + SCALE - 1),
                fill=color,
            )
    draw.text((cx + MARGIN, cy + MARGIN + 16 * SCALE + 4), f"{name}", fill=(232, 220, 192))

out = ROOT / "docs" / "sprites-preview.png"
img.save(out)
print(f"saved {out} ({len(cells)} sprites)")
