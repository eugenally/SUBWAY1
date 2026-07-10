# -*- coding: utf-8 -*-
"""assets/icon-source.png(정사각 원본) -> 앱/PWA 아이콘 소스 생성.

생성물:
  assets/icon-only.png        1024, 원본 전체 (레거시/일반)
  assets/icon-background.png  1024, 단색 배경(원본 모서리색)
  assets/icon-foreground.png  1024, 원본을 안전영역(72%)에 맞춰 여백 준 전경(투명)
  icons/icon-192.png, icon-512.png           PWA 일반 아이콘(전체)
  icons/icon-maskable-512.png                PWA maskable(안전영역 여백)
  icons/apple-touch-icon.png                 iOS 홈화면(180, 단색 배경 위)

이후 `npx @capacitor/assets generate --android` 로 안드로이드 리소스를 굽는다.
"""
from pathlib import Path
from PIL import Image

SRC = Path("assets/icon-source.png")
FG_SCALE = 0.72  # 적응형/마스커블 안전영역에 맞춘 전경 축소 비율


def load_square():
    im = Image.open(SRC).convert("RGBA")
    w, h = im.size
    s = min(w, h)
    im = im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s))
    return im


def bg_color(im):
    # 모서리 픽셀 평균으로 배경색 추정 (원본은 검정 배경)
    px = im.load()
    w, h = im.size
    pts = [px[0, 0], px[w - 1, 0], px[0, h - 1], px[w - 1, h - 1]]
    r = sum(p[0] for p in pts) // 4
    g = sum(p[1] for p in pts) // 4
    b = sum(p[2] for p in pts) // 4
    return (r, g, b, 255)


def padded(im, size, scale, bg=None):
    """size 정사각 캔버스 중앙에 im 을 scale 비율로 배치. bg=None 이면 투명."""
    canvas = Image.new("RGBA", (size, size), bg or (0, 0, 0, 0))
    inner = int(size * scale)
    resized = im.resize((inner, inner), Image.LANCZOS)
    off = (size - inner) // 2
    canvas.paste(resized, (off, off), resized)
    return canvas


def main():
    im = load_square()
    bg = bg_color(im)
    print("배경색 추정:", bg)

    assets = Path("assets"); assets.mkdir(exist_ok=True)
    icons = Path("icons"); icons.mkdir(exist_ok=True)

    # --- Capacitor 소스 ---
    im.resize((1024, 1024), Image.LANCZOS).save(assets / "icon-only.png")
    Image.new("RGBA", (1024, 1024), bg).save(assets / "icon-background.png")
    padded(im, 1024, FG_SCALE).save(assets / "icon-foreground.png")

    # --- PWA 아이콘 ---
    im.resize((192, 192), Image.LANCZOS).save(icons / "icon-192.png")
    im.resize((512, 512), Image.LANCZOS).save(icons / "icon-512.png")
    padded(im, 512, FG_SCALE, bg=bg).save(icons / "icon-maskable-512.png")
    padded(im, 180, 0.86, bg=bg).convert("RGB").save(icons / "apple-touch-icon.png")

    print("완료: assets/ 3종 + icons/ 4종 생성")


if __name__ == "__main__":
    main()
