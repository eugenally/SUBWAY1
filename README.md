# 다음열차 · 지하철 경로 대시보드

수도권 전철(서울 1~9호선 + 광역노선 + 인천 1·2호선, 647개 역) 경로 탐색 PWA.

- 추천 / 최단 시간 / 최단 거리 3가지 기준 경로 + 급행열차 포함/제외 선택
- 급행 구간은 노선색 + 빨간 줄무늬로 타임라인·지도에 표시
- 환승 시 방면 승강장 안내, 출발역 실시간(데모) 급행·일반 출발 정보
- 검색형 역 선택(키보드·스크린리더 접근성), 최근 검색 기록, GPS 최근접역
- 전체 노선도: 기본 SVG(오프라인) / 선택적 MapLibre GL 벡터타일 배경
- 안드로이드·아이폰 홈 화면 설치(PWA) + 앱스토어/플레이스토어 배포 스캐폴딩

## 로컬 실행

```bash
python dev_server.py          # http://localhost:8791 (no-cache 개발 서버)
```

`python -m http.server` 는 캐시 때문에 수정사항이 늦게 반영되므로 dev_server.py 사용을 권장.

## 데이터 갱신

1. [공공데이터포털](https://www.data.go.kr/data/15122916/fileData.do)에서
   `국토교통부_도시철도 전체노선` CSV를 받아 `resData/`에 저장
2. `python build_subway_graph.py` 실행 → `stations.json` / `edges.json` / `line_colors.json` 생성
3. 노선별 연결성 검증 리포트가 출력되므로 "조각 N개" 경고가 있으면 `EXTRA_EDGES` 보완

급행 정차역은 `js/config.js` 의 `EXPRESS_SERVICES` 에서 관리 (현재 9호선 급행,
경인선 급행, 공항철도 직통). 승강장 실측 안내문은 `PLATFORM_HINTS` 에 추가.

## 모바일 배포 (안드로이드 / 아이폰)

PWA 라서 **HTTPS 정적 호스팅에 올리기만 하면** 두 플랫폼 모두 설치해 쓸 수 있다.

### 1) 정적 호스팅에 올리기 (아래 중 하나)

- **GitHub Pages**: 저장소 push 후 Settings → Pages → 브랜치 선택.
  `https://<계정>.github.io/<repo>/` 로 서비스됨 (상대경로만 사용하므로 하위경로 OK)
- **Netlify / Vercel / Cloudflare Pages**: 폴더를 드래그&드롭하거나 저장소 연결

`python build_dist.py` 를 실행하면 배포에 필요한 파일만 `www/` 로 모인다
(`resData/`, `*.py`, `subway-proxy-server.js`, `node_modules` 등 제외). 이 `www/` 를 업로드.

### 2) 휴대폰에서 설치

- **안드로이드(Chrome)**: 사이트 접속 → 메뉴(⋮) → **"홈 화면에 추가"** 또는 주소창의 설치 아이콘
- **아이폰(Safari)**: 사이트 접속 → 공유(□↑) → **"홈 화면에 추가"**

설치하면 독립 실행(standalone) 앱으로 열리고, 한 번 로드된 코드/노선 데이터는
오프라인에서도 동작한다 (지도 타일·실시간 정보는 네트워크 필요).

### 3) 실시간 도착 정보 (선택)

실시간 정보는 [서울시 지하철 실시간 도착 API](http://swopenapi.seoul.go.kr) 인증키가
필요하며 브라우저에서 직접 호출할 수 없어(CORS) 프록시를 함께 배포해야 한다.

```bash
npm install
SUBWAY_API_KEY=발급키 SERVE_STATIC=1 npm start   # Render/Fly/Railway 등 Node 호스팅
```

- `render.yaml` / `Dockerfile` 제공 — Render 는 저장소 연결 후 대시보드에서
  `SUBWAY_API_KEY` 만 넣으면 앱(PWA)+API 를 한 서비스로 HTTPS 배포.
- 배포 후 `js/app-config.js` 의 `PROXY_BASE_URL` 에 프록시 주소를 넣으면
  출발 정보/도착 전광판이 실시간 데이터로 전환된다. 비워두면 데모 데이터로 동작.
- 프록시는 8초 TTL 캐시로 공공 API 호출 한도를 보호한다.

### 유의사항

- **HTTPS 필수**: PWA 설치·GPS(위치 권한)는 HTTPS(또는 localhost)에서만 동작
- 아이콘을 다시 만들려면 `pip install pillow && python make_icons.py`
- 코드/데이터를 수정해 재배포하면 서비스 워커가 다음 접속 때 자동 갱신
  (`sw.js` 의 `CACHE_NAME` 버전을 올리면 즉시 무효화)

---

## 앱스토어 / 플레이스토어 배포

먼저 배포용 웹 자산을 모은다 (`www/` 는 Capacitor `webDir` 및 정적 호스팅 공통 소스):

```bash
python build_geojson.py   # (MapLibre GL 지도를 쓸 때만) 노선/역 GeoJSON 생성
python build_dist.py      # index.html·css·js·icons·json 등을 www/ 로 복사
```

### 안드로이드 — 방법 중 하나만 선택

**A. Capacitor** (iOS 와 코드 공유, 네이티브 기능 확장 용이)
```bash
npm install
npx cap add android
npx cap sync android
npx cap open android      # Android Studio 에서 서명된 .aab 빌드 → Play Console 업로드
```
`capacitor.config.json` 의 `appId` 가 Play 패키지명이 된다(첫 배포 후 변경 불가).
현재 `metro_tracker.app` 로 설정돼 있는데, 밑줄 없는 역DNS 형식(예: `app.metrotracker`)을 권장.

**B. TWA (Bubblewrap)** — PWA 를 거의 그대로 래핑, 가장 간단
```bash
npm i -g @bubblewrap/cli
bubblewrap init --manifest https://<도메인>/manifest.webmanifest
bubblewrap build         # 서명된 .aab 생성
```
- `twa-manifest.json` 템플릿의 `REPLACE_WITH_YOUR_DOMAIN`/패키지명을 채운다.
- 도메인 소유 증명: `.well-known/assetlinks.json` 의 `sha256_cert_fingerprints` 를
  **앱 서명 키의 SHA-256 지문**으로 바꿔 배포 사이트에 올려야 링크가 검증된다
  (`keytool -list -v -keystore ...` 또는 Play Console → 앱 서명에서 확인).

### iOS — Capacitor (Mac + Xcode 필수)
```bash
npx cap add ios
npx cap sync ios
npx cap open ios          # Xcode 에서 빌드·아카이브 → App Store Connect 업로드
```
- 위치 권한: `ios/App/App/Info.plist` 에 `NSLocationWhenInUseUsageDescription` 문구 추가.
- Windows 라면 Mac 없이 [Codemagic]·[Ionic Appflow] 같은 클라우드 빌드 사용.
- **심사 리스크(중요)**: App Store 가이드라인 4.2(최소 기능)로 "웹사이트 래핑" 앱은
  반려될 수 있다. 실시간 도착 **푸시 알림**, 위젯, 위치 기반 알림 등 네이티브 가치를
  더하는 것을 권장(`@capacitor/push-notifications`, `@capacitor/geolocation` 등).

### 배포 비용/환경 요약
| | 플레이스토어 | 앱스토어 |
|---|---|---|
| 등록비 | $25 (1회) | $99 / 년 |
| 빌드 | Windows 가능 | **Mac + Xcode** (또는 클라우드 빌드) |
| PWA 수용도 | 관대(TWA 공식) | 까다로움(4.2) |

재배포 시엔 `python build_dist.py && npx cap sync` 후 각 스토어용 빌드를 다시 만든다.
"# SUBWAY1" 
