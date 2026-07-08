# -*- coding: utf-8 -*-
"""
공공데이터 CSV -> 대시보드용 그래프(JSON) 변환 스크립트

사용법:
    1) data.go.kr 에서 아래 파일을 내려받아 resData/ 에 둔다

       - 국토교통부_도시철도 전체노선 (전국 도시철도 역사·좌표·노선 통합)
         https://www.data.go.kr/data/15122916/fileData.do
         -> 이 파일 하나로 수도권 전 노선(서울 1~9호선 + 광역노선 + 인천 1·2호선)이
            모두 포함된다. 아래 보조 파일은 없어도 된다.

       (보조/검증용)
       - 서울교통공사_1_8호선 역사 좌표(위경도) 정보
         https://www.data.go.kr/data/15099316/fileData.do
       - 인천교통공사_도시철도역사정보
         https://www.data.go.kr/data/15083751/fileData.do

    2) python build_subway_graph.py 실행
    3) stations.json, edges.json, line_colors.json 이 생성된다
       -> index.html 이 이 파일들을 읽어 경로탐색/노선도에 사용한다

동작 방식:
    - 원본 노선명(경부선/경인선/안산과천선 등 운영 노선 단위)을 실제 이용자가
      아는 운행계통 이름(1호선/4호선/수인분당선 ...)으로 통일한다 (LINE_NAME_NORMALIZE).
    - 비수도권(부산/대구/광주/대전 등) 노선은 제외한다 (EXCLUDE_LINES).
    - 공공데이터의 행 순서가 실제 역 순서와 다른 노선이 있어(경인선 등),
      행 순서를 신뢰하지 않고 역 좌표로 최소신장트리(MST)를 만들어
      인접역 연결을 복원한다. 지선(성수지선/마천지선 등)도 자연스럽게 이어진다.
    - 순환선(2호선 본선)이나 MST가 틀리는 구간은 STATION_ORDER_OVERRIDE 로
      명시적인 역 순서를 지정해 바로잡는다.
    - 원본 노선이 다른 파일/조각으로 나뉘어 같은 운행계통을 이루는 경우
      (예: 1호선 = 서울지하철 구간 + 경부선 + 경인선) 조각 사이 연결은
      EXTRA_EDGES 로 잇는다. 빌드 후 노선별 연결성 검사로 누락을 알려준다.
    - 역간 소요시간은 위경도 직선거리(하버사인)를 평균 표정속도로 나눈 추정값.
"""

import csv
import json
import math
import re
import sys
from pathlib import Path

# ---------------------------------------------------------------
# 설정
# ---------------------------------------------------------------
CSV_FILES = [
    "resData/국토교통부_도시철도 전체노선.csv",
]

AVG_SPEED_KMH = 34          # 지하철 표정속도(역간 평균, 정차시간 포함 추정)
MIN_EDGE_MINUTES = 1.5      # 역간 최소 소요시간(너무 붙어있는 역 보정용)

# 원본 노선명 -> 운행계통 이름
LINE_NAME_NORMALIZE = {
    "경부선": "1호선", "경인선": "1호선", "경원선": "1호선", "장항선": "1호선",
    "일산선": "3호선",
    "안산과천선": "4호선", "진접선": "4호선",
    "도시철도 7호선": "7호선",                 # 인천교통공사 관할 7호선 연장 구간
    "수도권 광역철도 8호선": "8호선",           # 별내선(남양주) 구간
    "서울 도시철도 9호선": "9호선", "수도권  도시철도 9호선": "9호선",
    "수도권 도시철도 9호선": "9호선",
    "분당선": "수인분당선", "수인선": "수인분당선",
    "인천국제공항선": "공항철도",
    "김포도시철도": "김포골드라인",
    "수도권 경량도시철도 신림선": "신림선",
    "의정부": "의정부경전철",
    "인천지하철 1호선": "인천1호선", "인천지하철 2호선": "인천2호선",
}

# 수도권이 아니거나 여객 운행하지 않는 노선은 제외
EXCLUDE_LINES = {
    "부산 도시철도 1호선", "부산 도시철도 2호선", "부산 도시철도 3호선",
    "부산 경량도시철도 4호선", "부산김해경전철", "동해선",
    "대구 도시철도 1호선", "대구 도시철도 2호선", "대구 도시철도 3호선", "대경선",
    "광주도시철도 1호선", "대전 도시철도 1호선",
    "자기부상철도",  # 인천공항 자기부상철도: 운행 중단
}

# 원본 노선에서 제외할 역: 경원선 데이터의 용산~청량리 구간은
# 실제로는 경의중앙선 운행계통이라 1호선으로 잘못 표시되는 것을 막는다
LINE_STATION_DROP = {
    "경원선": ["용산", "이촌", "서빙고", "한남", "옥수", "응봉", "왕십리", "청량리"],
}

# MST 로 복원할 수 없는 순서를 명시. 값은 "경로 목록"(경로 = 역명 순서 리스트).
# 순환선은 첫 역을 끝에 한 번 더 적으면 고리로 이어진다.
STATION_ORDER_OVERRIDE = {
    "2호선": [
        # 본선 순환 (시청 -> ... -> 충정로 -> 시청)
        ["시청", "을지로입구", "을지로3가", "을지로4가", "동대문역사문화공원", "신당",
         "상왕십리", "왕십리", "한양대", "뚝섬", "성수", "건대입구", "구의", "강변",
         "잠실나루", "잠실", "잠실새내", "종합운동장", "삼성", "선릉", "역삼", "강남",
         "교대", "서초", "방배", "사당", "낙성대", "서울대입구", "봉천", "신림",
         "신대방", "구로디지털단지", "대림", "신도림", "문래", "영등포구청", "당산",
         "합정", "홍대입구", "신촌", "이대", "아현", "충정로", "시청"],
        # 성수지선
        ["성수", "용답", "신답", "용두", "신설동"],
        # 신정지선 (까치산은 2호선 데이터에 없지만 5호선 역으로 존재)
        ["신도림", "도림천", "양천구청", "신정네거리", "까치산"],
    ],
}

# 같은 운행계통의 원본 조각 사이를 잇는 연결 (운행계통명, 역A, 역B)
EXTRA_EDGES = [
    ("1호선", "서울역", "남영"),        # 지하서울역 구간 <-> 경부선
    ("1호선", "청량리", "회기"),        # 지하청량리 구간 <-> 경원선
    ("1호선", "구로", "구일"),          # 경부선 <-> 경인선
    ("1호선", "천안", "봉명"),          # 경부선 <-> 장항선
    ("4호선", "남태령", "선바위"),      # 4호선 <-> 안산과천선
    ("4호선", "불암산", "별내별가람"),  # 4호선 <-> 진접선 (불암산 = 구 당고개)
    ("7호선", "온수", "까치울"),        # 서울 구간 <-> 인천 구간
    ("8호선", "동구릉", "다산"),        # 구리 구간 <-> 남양주(별내선) 구간
    ("9호선", "신논현", "언주"),        # 9호선 1단계 <-> 2·3단계
    ("수인분당선", "수원", "고색"),     # 분당선 <-> 수인선
]

# 원본 데이터의 좌표 오류 보정 (역명 -> (위도, 경도))
# 경의중앙선 양원역이 경북 영동선 양원역 좌표로 잘못 들어가 있다
COORD_PATCH = {
    "양원": (37.606631, 127.107702),
}

# 데이터에 없는 노선 소속을 보충 (까치산: 2호선 신정지선 종점)
LINES_PATCH = {
    "까치산": ["2호선"],
}

# 역명 표기 통일: 정규화(괄호 제거 + 끝의 '역' 제거) 이후 적용된다
STATION_NAME_ALIAS = {
    "서울": "서울역",       # '서울역'이 더 자연스러워 되살린다
    "이수": "총신대입구",   # 4호선 총신대입구 = 7호선 이수 (같은 역)
}

# 컬럼명이 파일마다 다를 수 있어 후보 목록으로 매칭한다
COL_CANDIDATES = {
    # '노선명'을 '호선'보다 먼저 두어야 '노선번호'(코드) 컬럼에 잘못 매칭되지 않는다
    "line": ["노선명", "호선명", "호선", "노선"],
    "name": ["역사명", "역명", "지하철역명", "전철역명"],
    "lat":  ["위도", "역위도", "lat", "LAT", "Y좌표", "y"],
    "lng":  ["경도", "역경도", "lng", "lon", "LON", "X좌표", "x"],
}

LINE_COLOR_HEX = {
    # 서울 지하철 1~9호선
    "1호선": "#0052A4", "2호선": "#00A84D", "3호선": "#EF7C1C", "4호선": "#00A5DE",
    "5호선": "#996CAC", "6호선": "#CD7C2F", "7호선": "#747F00", "8호선": "#E6186C",
    "9호선": "#BDB092",
    # 수도권 광역노선
    "수인분당선": "#FABE00", "신분당선": "#D4003B", "경의중앙선": "#77C4A3",
    "공항철도": "#0090D2", "경춘선": "#178C72", "우이신설선": "#B7C452",
    "서해선": "#81A914", "김포골드라인": "#A17800", "신림선": "#6789CA",
    "경강선": "#003DA5", "에버라인": "#56AB2D", "의정부경전철": "#FDA600",
    # 인천 도시철도
    "인천1호선": "#7CA8D5", "인천2호선": "#ED8B00",
}

# 노선도/선택 UI 에서 쓰는 노선 표시 순서
LINE_DISPLAY_ORDER = [
    "1호선", "2호선", "3호선", "4호선", "5호선", "6호선", "7호선", "8호선", "9호선",
    "공항철도", "경의중앙선", "경춘선", "수인분당선", "신분당선", "우이신설선",
    "신림선", "서해선", "경강선", "김포골드라인", "에버라인", "의정부경전철",
    "인천1호선", "인천2호선",
]


def find_col(header, candidates):
    for cand in candidates:
        for col in header:
            if cand in col:
                return col
    return None


def read_csv_flexible(path):
    """CP949/UTF-8 두 인코딩을 순서대로 시도해서 읽는다."""
    for enc in ("utf-8-sig", "cp949", "euc-kr"):
        try:
            with open(path, encoding=enc) as f:
                reader = csv.DictReader(f)
                rows = list(reader)
            return rows
        except (UnicodeDecodeError, UnicodeError):
            continue
    raise RuntimeError(f"인코딩을 확인할 수 없습니다: {path}")


def haversine_km(lat1, lng1, lat2, lng2):
    R = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * R * math.asin(math.sqrt(a))


def normalize_name(raw_name):
    """괄호 부가정보(예: '왕십리(성동구청)')와 끝의 '역'을 정리하고 별칭을 적용한다."""
    name = re.sub(r"\s*\([^)]*\)\s*", "", raw_name).strip()
    name = re.sub(r"\s+", "", name)
    if len(name) > 1 and name.endswith("역"):
        name = name[:-1]
    return STATION_NAME_ALIAS.get(name, name)


def normalize_line(raw_line):
    line = raw_line.strip()
    # 서울교통공사 CSV처럼 호선이 숫자만 있는 경우 -> 'N호선'
    if re.fullmatch(r"\d+", line):
        line = f"{line}호선"
    return LINE_NAME_NORMALIZE.get(line, line)


def load_stations(files):
    stations = {}    # name -> {lines:set, lat, lng}
    raw_groups = {}  # (원본노선명, 운행계통명) -> [name, ...] (등장 순서, 중복 제거)

    for path in files:
        rows = read_csv_flexible(path)
        if not rows:
            continue
        header = rows[0].keys()
        c_line = find_col(header, COL_CANDIDATES["line"])
        c_name = find_col(header, COL_CANDIDATES["name"])
        c_lat = find_col(header, COL_CANDIDATES["lat"])
        c_lng = find_col(header, COL_CANDIDATES["lng"])

        if not all([c_line, c_name, c_lat, c_lng]):
            print(f"[경고] {path} 에서 필요한 컬럼을 찾지 못했습니다: {list(header)}")
            continue

        for row in rows:
            raw_line = (row.get(c_line) or "").strip()
            if not raw_line or raw_line in EXCLUDE_LINES:
                continue
            line = normalize_line(raw_line)
            name = normalize_name(row[c_name])
            if name in LINE_STATION_DROP.get(raw_line, []):
                continue
            try:
                lat = float(row[c_lat])
                lng = float(row[c_lng])
            except (ValueError, TypeError):
                continue

            if name not in stations:
                stations[name] = {"lines": set(), "lat": lat, "lng": lng}
            stations[name]["lines"].add(line)

            key = (raw_line, line)
            raw_groups.setdefault(key, [])
            if name not in raw_groups[key]:
                raw_groups[key].append(name)

    for name, lines in LINES_PATCH.items():
        if name in stations:
            stations[name]["lines"].update(lines)

    for name, (lat, lng) in COORD_PATCH.items():
        if name in stations:
            stations[name]["lat"] = lat
            stations[name]["lng"] = lng

    return stations, raw_groups


def mst_edges(names, stations):
    """역 좌표 기반 최소신장트리로 노선의 인접역 연결을 복원한다 (Prim)."""
    nodes = [n for n in names if n in stations]
    if len(nodes) < 2:
        return []
    coords = {n: (stations[n]["lat"], stations[n]["lng"]) for n in nodes}

    in_tree = {nodes[0]}
    edges = []
    # (비용, from, to) 후보를 반복 탐색 - n<=60 수준이라 단순 O(n^2)로 충분
    while len(in_tree) < len(nodes):
        best = None
        for a in in_tree:
            for b in nodes:
                if b in in_tree:
                    continue
                d = haversine_km(*coords[a], *coords[b])
                if best is None or d < best[0]:
                    best = (d, a, b)
        _, a, b = best
        in_tree.add(b)
        edges.append((a, b))
    return edges


def build_edges(stations, raw_groups):
    edge_map = {}  # (min, max, line) -> minutes

    def add(a, b, line):
        if a not in stations or b not in stations or a == b:
            return
        key = (min(a, b), max(a, b), line)
        if key in edge_map:
            return
        sa, sb = stations[a], stations[b]
        dist = haversine_km(sa["lat"], sa["lng"], sb["lat"], sb["lng"])
        edge_map[key] = max(MIN_EDGE_MINUTES, round((dist / AVG_SPEED_KMH) * 60, 1))

    overridden = set(STATION_ORDER_OVERRIDE.keys())

    for (raw_line, line), names in raw_groups.items():
        if line in overridden:
            continue  # 아래에서 명시 경로로 처리
        for a, b in mst_edges(names, stations):
            add(a, b, line)

    for line, paths in STATION_ORDER_OVERRIDE.items():
        for path in paths:
            for i in range(len(path) - 1):
                a, b = path[i], path[i + 1]
                if a not in stations or b not in stations:
                    print(f"[경고] {line} 순서 지정에 없는 역: {a if a not in stations else b}")
                    continue
                add(a, b, line)

    for line, a, b in EXTRA_EDGES:
        if a not in stations or b not in stations:
            print(f"[경고] EXTRA_EDGES 의 역을 찾을 수 없습니다: {line} {a}-{b}")
            continue
        add(a, b, line)

    return [
        {"from": a, "to": b, "line": line, "minutes": minutes}
        for (a, b, line), minutes in edge_map.items()
    ]


def validate(stations, edges):
    """노선별 연결성과 의심스러운 간선을 리포트한다."""
    from collections import defaultdict

    by_line = defaultdict(list)
    for e in edges:
        by_line[e["line"]].append(e)

    print("\n--- 노선별 검증 ---")
    for line in sorted(by_line, key=lambda l: LINE_DISPLAY_ORDER.index(l) if l in LINE_DISPLAY_ORDER else 99):
        es = by_line[line]
        nodes = {e["from"] for e in es} | {e["to"] for e in es}
        # 연결 요소 수 확인 (BFS)
        adj = defaultdict(list)
        for e in es:
            adj[e["from"]].append(e["to"])
            adj[e["to"]].append(e["from"])
        seen, comps = set(), 0
        for n in nodes:
            if n in seen:
                continue
            comps += 1
            stack = [n]
            while stack:
                cur = stack.pop()
                if cur in seen:
                    continue
                seen.add(cur)
                stack.extend(adj[cur])
        longest = max(es, key=lambda e: e["minutes"])
        flag = "" if comps == 1 else f"  <<< 조각 {comps}개! EXTRA_EDGES 확인 필요"
        print(f"  {line}: 역 {len(nodes)}개, 간선 {len(es)}개, "
              f"최장 간선 {longest['from']}-{longest['to']} {longest['minutes']}분{flag}")

    # 전체 그래프 연결성
    adj = defaultdict(list)
    for e in edges:
        adj[e["from"]].append(e["to"])
        adj[e["to"]].append(e["from"])
    all_nodes = set(stations.keys())
    seen = set()
    stack = [next(iter(all_nodes))]
    while stack:
        cur = stack.pop()
        if cur in seen:
            continue
        seen.add(cur)
        stack.extend(adj[cur])
    isolated = all_nodes - seen
    if isolated:
        print(f"\n[경고] 전체 네트워크에서 떨어져 있는 역 {len(isolated)}개: {sorted(isolated)[:20]}")
    else:
        print("\n전체 네트워크 연결성: OK (모든 역이 하나로 이어짐)")


def main():
    files = [f for f in CSV_FILES if Path(f).exists()]
    missing = [f for f in CSV_FILES if not Path(f).exists()]
    if missing:
        print("[경고] 다음 파일을 찾을 수 없어 건너뜁니다:", missing)
    if not files:
        print("CSV_FILES 목록의 파일을 찾을 수 없습니다. resData/ 폴더를 확인해주세요.")
        sys.exit(1)

    stations, raw_groups = load_stations(files)
    edges = build_edges(stations, raw_groups)

    stations_out = {
        name: {
            "lines": sorted(
                info["lines"],
                key=lambda l: LINE_DISPLAY_ORDER.index(l) if l in LINE_DISPLAY_ORDER else 99,
            ),
            "lat": info["lat"],
            "lng": info["lng"],
        }
        for name, info in stations.items()
    }

    Path("stations.json").write_text(
        json.dumps(stations_out, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    Path("edges.json").write_text(
        json.dumps(edges, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    colors_out = {"_order": LINE_DISPLAY_ORDER, **LINE_COLOR_HEX}
    Path("line_colors.json").write_text(
        json.dumps(colors_out, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    lines_found = sorted({e["line"] for e in edges})
    missing_colors = [l for l in lines_found if l not in LINE_COLOR_HEX]

    print(f"완료: 역 {len(stations_out)}개, 간선 {len(edges)}개, 노선 {len(lines_found)}개")
    print("stations.json / edges.json / line_colors.json 생성됨")
    if missing_colors:
        print(f"[안내] LINE_COLOR_HEX 에 색상이 없는 노선: {missing_colors}")

    validate(stations_out, edges)


if __name__ == "__main__":
    main()
