# 벡터타일(PMTiles) 배경 지도 만들기 — MapLibre GL 용

`APP_CONFIG.MAP_ENGINE = 'gl'` 로 바꾸면 전체 노선도가 **MapLibre GL** 로 렌더링됩니다.
이때 배경 지도(도로·물·지명)를 **필요한 지역(수도권)만** 잘라 벡터타일로 패키징합니다.

노선/역 오버레이는 이미 `geo/lines.geojson`, `geo/stations.geojson` 으로 생성돼
있으므로(=`python build_geojson.py`) 타일로 구울 필요가 없습니다. 배경 지도만 만들면 됩니다.

> **왜 MBTiles 가 아니라 PMTiles?**
> MBTiles 는 SQLite 라 별도 타일 서버가 필요합니다. PWA/오프라인 앱(Capacitor 번들)에는
> **단일 파일 + HTTP Range 요청으로 서버 없이 읽히는 PMTiles** 가 훨씬 적합합니다.
> 아래 파이프라인은 MBTiles 로 구운 뒤 PMTiles 로 변환합니다(둘 다 남습니다).

## 1) 수도권 OSM 원본 내려받기

[Geofabrik](https://download.geofabrik.de/asia/south-korea.html) 에서 한국 전체
`south-korea-latest.osm.pbf` 를 받습니다. (수도권만 더 자르려면 `osmium extract` 로
bbox `126.5,37.0,127.5,37.9` 정도를 잘라 용량을 줄일 수 있습니다.)

```bash
# (선택) 수도권만 잘라내기 - osmium-tool 필요
osmium extract -b 126.5,37.0,127.5,37.9 south-korea-latest.osm.pbf -o sudogwon.osm.pbf
```

## 2) OSM → 벡터타일(MBTiles) — planetiler (권장, 자바 하나로 끝)

```bash
# planetiler.jar 다운로드: https://github.com/onthegomap/planetiler/releases
java -Xmx4g -jar planetiler.jar \
  --osm-path=sudogwon.osm.pbf \
  --output=map/sudogwon.mbtiles \
  --minzoom=6 --maxzoom=14
```

## 3) MBTiles → PMTiles (서버리스 단일 파일)

```bash
# pmtiles CLI: https://github.com/protomaps/go-pmtiles/releases
pmtiles convert map/sudogwon.mbtiles map/sudogwon.pmtiles
```

`map/sudogwon.pmtiles` 하나가 배경 지도 전체입니다. 이 파일을 정적 호스팅에 함께 올립니다
(오프라인 앱이면 Capacitor `public/` 에 번들).

## 4) MapLibre 베이스 스타일(`map/style.json`)

planetiler 는 OpenMapTiles 스키마를 따르므로, 다크 스타일을 하나 두고 소스만 PMTiles 로
가리킵니다. 최소 예시:

```json
{
  "version": 8,
  "name": "next-train-dark",
  "glyphs": "fonts/{fontstack}/{range}.pbf",
  "sources": {
    "basemap": { "type": "vector", "url": "pmtiles://map/sudogwon.pmtiles" }
  },
  "layers": [
    { "id": "bg", "type": "background", "paint": { "background-color": "#0a0c0f" } },
    { "id": "water", "type": "fill", "source": "basemap", "source-layer": "water",
      "paint": { "fill-color": "#12202b" } },
    { "id": "roads", "type": "line", "source": "basemap", "source-layer": "transportation",
      "paint": { "line-color": "#20262f", "line-width": 0.8 } },
    { "id": "place", "type": "symbol", "source": "basemap", "source-layer": "place",
      "layout": { "text-field": ["get", "name:ko"], "text-font": ["Noto Sans Regular"], "text-size": 11 },
      "paint": { "text-color": "#5a636f", "text-halo-color": "#0a0c0f", "text-halo-width": 1 } }
  ]
}
```

(완성형 다크 스타일이 필요하면 [OpenMapTiles dark-matter](https://github.com/openmaptiles/dark-matter-gl-style)
스타일의 `sources` 를 위 PMTiles 로 바꿔 쓰면 됩니다. 한글 라벨용 글리프 `fonts/` 는
`font-maker`(FontMaker) 로 Noto Sans KR 를 pbf 로 구워 `fonts/` 에 둡니다.)

## 5) MapLibre 라이브러리 self-host

CSP/오프라인을 위해 CDN 대신 로컬에 둡니다. `vendor/` 폴더에:

- `maplibre-gl.js`, `maplibre-gl.css` — https://github.com/maplibre/maplibre-gl-js/releases
- `pmtiles.js` — https://github.com/protomaps/PMTiles/releases (js 빌드)

`index.html` `<head>` 에 추가:

```html
<link rel="stylesheet" href="vendor/maplibre-gl.css">
<script src="vendor/maplibre-gl.js"></script>
<script src="vendor/pmtiles.js"></script>
```

## 6) 활성화

`js/app-config.js` 에서:

```js
MAP_ENGINE: 'gl',
MAP_STYLE_URL: 'map/style.json',
```

준비가 덜 됐으면 `js/map-gl.js` 가 throw 하고 자동으로 기존 SVG 노선도로 폴백하므로
앱이 깨지지 않습니다. 노선/역 오버레이와 경로 강조(급행 빨간 대시 포함)는
`map-gl.js` 가 GeoJSON 소스로 자동 처리합니다.
