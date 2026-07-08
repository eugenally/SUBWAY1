# -*- coding: utf-8 -*-
"""PWA 아이콘 생성: icons/ 폴더에 192/512/maskable/apple-touch PNG를 만든다.
사용: pip install pillow && python make_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

BG = (10, 12, 15)        # --bg
GREEN = (0, 168, 77)     # 2호선 초록 (브랜드 색)
DARK = (4, 23, 12)
WHITE = (238, 240, 243)
YELLOW = (255, 204, 0)


def draw_icon(size, maskable=False):
    img = Image.new("RGBA", (size, size), BG)
    d = ImageDraw.Draw(img)
    s = size / 512.0  # 512 기준 좌표계

    # maskable 은 안전영역(중앙 80%)에 맞춰 그림을 축소
    def px(v):
        scale = 0.78 if maskable else 1.0
        return (v - 256) * s * scale + size / 2

    def box(x0, y0, x1, y1):
        return [px(x0), px(y0), px(x1), px(y1)]

    # 열차 몸체 (둥근 사각형)
    d.rounded_rectangle(box(96, 96, 416, 356), radius=64 * s, fill=GREEN)
    # 전면 창
    d.rounded_rectangle(box(136, 140, 376, 240), radius=28 * s, fill=DARK)
    # 헤드라이트 2개
    d.ellipse(box(150, 280, 210, 336), fill=YELLOW)
    d.ellipse(box(302, 280, 362, 336), fill=YELLOW)
    # 바퀴
    d.ellipse(box(140, 380, 216, 452), fill=WHITE)
    d.ellipse(box(296, 380, 372, 452), fill=WHITE)
    # 선로
    d.rounded_rectangle(box(80, 462, 432, 478), radius=8 * s, fill=(77, 85, 96))

    return img


def main():
    out = Path("icons")
    out.mkdir(exist_ok=True)

    draw_icon(192).save(out / "icon-192.png")
    draw_icon(512).save(out / "icon-512.png")
    draw_icon(512, maskable=True).save(out / "icon-maskable-512.png")
    # iOS 홈 화면 아이콘 (불투명 배경 180x180 권장)
    apple = draw_icon(512).convert("RGB").resize((180, 180), Image.LANCZOS)
    apple.save(out / "apple-touch-icon.png")

    print("icons/ 에 icon-192, icon-512, icon-maskable-512, apple-touch-icon 생성 완료")


if __name__ == "__main__":
    main()
