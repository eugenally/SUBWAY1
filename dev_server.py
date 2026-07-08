# -*- coding: utf-8 -*-
"""개발용 정적 서버: 캐시를 꺼서 수정한 JS/CSS가 항상 즉시 반영되게 한다.
사용: python dev_server.py [포트]  (기본 8791)
"""
import os
import sys
from http.server import HTTPServer, SimpleHTTPRequestHandler


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-cache, no-store, must-revalidate")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


if __name__ == "__main__":
    port = int(os.environ.get("PORT") or (sys.argv[1] if len(sys.argv) > 1 else 8791))
    print(f"dev server: http://localhost:{port}")
    HTTPServer(("", port), NoCacheHandler).serve_forever()
