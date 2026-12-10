# Low Sun local server: the same layout as the live site (website at /, game at /game/).
# Leaderboard reads (/api/scores, /game/api/scores) are forwarded to the live server; score posts are refused,
# so testing never writes to the real leaderboards. Run from the repository root: python tools/dev_server.py [port]
import http.server, sys, urllib.request
LIVE = "https://low-sun-five.berdal.dev/api/scores"
class H(http.server.SimpleHTTPRequestHandler):
    def _api(self): return self.path.split("?")[0] in ("/api/scores", "/game/api/scores")
    def do_GET(self):
        if not self._api(): return super().do_GET()
        q = self.path.split("?", 1)[1] if "?" in self.path else ""
        try:
            req = urllib.request.Request(LIVE + ("?" + q if q else ""), headers={"User-Agent": "Mozilla/5.0 (Low Sun local dev server)"})      # (Cloudflare refuses the default Python client name)
            with urllib.request.urlopen(req, timeout=8) as r: body = r.read()
            self.send_response(200); self.send_header("content-type", "application/json")
        except Exception:
            body = b'{"error":"live leaderboard unreachable"}'; self.send_response(502); self.send_header("content-type", "application/json")
        self.end_headers(); self.wfile.write(body)
    def do_POST(self):
        if not self._api(): return self.send_error(405)
        self.send_response(503); self.send_header("content-type", "application/json"); self.end_headers()
        self.wfile.write(b'{"error":"scores are not saved when testing locally"}')
    def end_headers(self): self.send_header("Cache-Control", "no-store"); super().end_headers()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 5173), H).serve_forever()
