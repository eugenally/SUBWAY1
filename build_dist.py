# -*- coding: utf-8 -*-
"""배포용 웹 자산만 www/ 로 모은다.

정적 호스팅 업로드, Capacitor(webDir=www), TWA 모두 이 www/ 를 소스로 쓴다.
파이썬 스크립트/원본 CSV/서버/네이티브 폴더는 제외한다.
(capacitor.config.json 의 webDir 와 일치해야 함)

사용: python build_dist.py
"""
import shutil
from pathlib import Path

DIST = Path("www")

# 반드시 포함할 파일/폴더 (존재하는 것만 복사)
INCLUDE = [
    "index.html", "manifest.webmanifest", "sw.js",
    "css", "js", "icons", "geo",
    "stations.json", "edges.json", "line_colors.json",
    # 준비됐을 때만 포함되는 선택 자산
    "map", "vendor", "fonts",
    ".well-known",
]


def main():
    if DIST.exists():
        shutil.rmtree(DIST)
    DIST.mkdir()

    copied = []
    for name in INCLUDE:
        src = Path(name)
        if not src.exists():
            continue
        dst = DIST / name
        if src.is_dir():
            shutil.copytree(src, dst)
        else:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
        copied.append(name)

    print("www/ 생성 완료. 포함:", ", ".join(copied))
    print("정적 호스팅엔 www/ 를 업로드하고, Capacitor 는 webDir=www 를 사용합니다.")
    print("이후: npx cap sync  ->  npx cap open android / ios")


if __name__ == "__main__":
    main()
