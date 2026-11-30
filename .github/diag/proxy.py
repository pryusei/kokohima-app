# 診断用（マージしない）。Claude Code の要求を記録して api.anthropic.com に中継する。キーは記録しない
import json, sys, urllib.request, urllib.error
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
SECRET = {"x-api-key", "authorization"}
HOP = {"host", "content-length", "connection", "accept-encoding"}
n = 0
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        global n
        body = self.rfile.read(int(self.headers.get("content-length", 0)))
        hdrs = {k: v for k, v in self.headers.items() if k.lower() not in HOP}
        n += 1
        if self.path.startswith("/v1/messages") and "count_tokens" not in self.path:
            json.dump({"path": self.path, "headers": {k: v for k, v in hdrs.items() if k.lower() not in SECRET},
                       "body": json.loads(body)}, open(f"/tmp/req{n}.json", "w"))
        req = urllib.request.Request("https://api.anthropic.com" + self.path, data=body, headers=hdrs, method="POST")
        try:
            r = urllib.request.urlopen(req); status, data, rh = r.status, r.read(), r.headers
        except urllib.error.HTTPError as e:
            status, data, rh = e.code, e.read(), e.headers
        print(f"[proxy] #{n} {self.path} -> {status} {data[:300].decode(errors='replace') if status >= 400 else ''}", flush=True)
        self.send_response(status)
        for k, v in rh.items():
            if k.lower() not in {"transfer-encoding", "content-length", "connection", "content-encoding"}:
                self.send_header(k, v)
        self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def log_message(self, *a): pass
ThreadingHTTPServer(("127.0.0.1", 8765), H).serve_forever()
