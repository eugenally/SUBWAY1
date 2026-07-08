# -*- coding: utf-8 -*-
"""Google Fonts 를 self-host 용으로 내려받아 fonts/ 에 저장한다.

오프라인 동작 + 프라이버시(구글 요청 제거)를 위해 폰트를 로컬에 둔다.
인터넷 연결이 필요하며, 빌드 시 1회만 실행하면 된다.

사용: python fetch_fonts.py
결과: fonts/*.woff2 + fonts/fonts.css 생성

그다음 index.html 의 Google Fonts <link> 두 줄을 아래 한 줄로 교체:
    <link rel="stylesheet" href="fonts/fonts.css">
"""
import re
import urllib.request
from pathlib import Path

# index.html 이 사용하는 것과 동일한 요청
CSS_URL = (
    "https://fonts.googleapis.com/css2"
    "?family=Big+Shoulders+Display:wght@600;700;800;900"
    "&family=Noto+Sans+KR:wght@400;500;600;700;900"
    "&family=JetBrains+Mono:wght@400;500;700&display=swap"
)
# woff2 를 받으려면 최신 브라우저 UA 로 요청해야 한다
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")


def fetch(url, headers=None):
    req = urllib.request.Request(url, headers=headers or {})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def main():
    out = Path("fonts")
    out.mkdir(exist_ok=True)

    css = fetch(CSS_URL, {"User-Agent": UA}).decode("utf-8")
    urls = re.findall(r"url\((https://[^)]+\.woff2)\)", css)
    print(f"woff2 {len(urls)}개 발견, 내려받는 중...")

    for i, url in enumerate(sorted(set(urls))):
        name = f"font-{i:02d}-{url.rsplit('/', 1)[-1]}"
        if not name.endswith(".woff2"):
            name += ".woff2"
        (out / name).write_bytes(fetch(url, {"User-Agent": UA}))
        css = css.replace(url, name)  # CSS 안의 절대 URL을 로컬 파일명으로 치환

    (out / "fonts.css").write_text(css, encoding="utf-8")
    print(f"완료: fonts/ 에 woff2 {len(set(urls))}개 + fonts.css 생성")
    print("이제 index.html 의 Google Fonts <link> 를 <link rel=\"stylesheet\" href=\"fonts/fonts.css\"> 로 교체하세요.")


if __name__ == "__main__":
    main()
