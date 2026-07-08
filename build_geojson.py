# -*- coding: utf-8 -*-
"""stations.json / edges.json / line_colors.json -> MapLibre 용 GeoJSON 생성

생성물:
  - geo/lines.geojson     : 노선 구간(LineString), 속성 {line, color}
  - geo/stations.geojson  : 역(Point), 속성 {name, lines, transfer, color}

이 GeoJSON 은 벡터타일로 굽지 않아도 될 만큼 작으므로(수백 개 피처)
MapLibre 에서 GeoJSON 소스로 바로 올린다. 배경 지도(도로/물)만 PMTiles 로
패키징한다 (build_pmtiles.md 참고).

사용: python build_geojson.py
"""
import json
from pathlib import Path


def load(name):
    return json.loads(Path(name).read_text(encoding="utf-8"))


def main():
    stations = load("stations.json")
    edges = load("edges.json")
    colors = load("line_colors.json")
    colors.pop("_order", None)

    def color_of(line):
        return colors.get(line, "#8d95a3")

    # --- 노선 구간 ---
    line_features = []
    for e in edges:
        a, b = stations.get(e["from"]), stations.get(e["to"])
        if not a or not b:
            continue
        line_features.append({
            "type": "Feature",
            "properties": {
                "line": e["line"],
                "color": color_of(e["line"]),
                "minutes": e.get("minutes", 0),
            },
            "geometry": {
                "type": "LineString",
                "coordinates": [[a["lng"], a["lat"]], [b["lng"], b["lat"]]],
            },
        })

    # --- 역 ---
    station_features = []
    for name, info in stations.items():
        lines = info.get("lines", [])
        station_features.append({
            "type": "Feature",
            "properties": {
                "name": name,
                "lines": ", ".join(lines),
                "transfer": 1 if len(lines) > 1 else 0,
                "color": color_of(lines[0]) if lines else "#8d95a3",
            },
            "geometry": {"type": "Point", "coordinates": [info["lng"], info["lat"]]},
        })

    out = Path("geo")
    out.mkdir(exist_ok=True)
    (out / "lines.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": line_features}, ensure_ascii=False),
        encoding="utf-8")
    (out / "stations.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": station_features}, ensure_ascii=False),
        encoding="utf-8")

    print(f"geo/lines.geojson ({len(line_features)} 구간), "
          f"geo/stations.geojson ({len(station_features)} 역) 생성 완료")


if __name__ == "__main__":
    main()
