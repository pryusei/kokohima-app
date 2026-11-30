# 診断用（マージしない）。記録した Claude Code の要求を、ヘッダーや項目を1つずつ外して送り直す
import glob, json, os, urllib.request, urllib.error
files = sorted(glob.glob("/tmp/req*.json"), key=lambda p: int(p[8:-5]))
if not files: print("記録した要求がない"); raise SystemExit
recs = [json.load(open(f)) for f in files]
for f, r in zip(files, recs): print(f, r["body"].get("model"), "max_tokens", r["body"].get("max_tokens"), "bytes", len(json.dumps(r["body"])))
rec = max(recs, key=lambda r: len(json.dumps(r["body"])))
body, headers = rec["body"], rec["headers"]
print("path:", rec["path"])
print("headers:", json.dumps(headers, ensure_ascii=False))
print("body の項目:", sorted(body.keys()))
print("model:", body.get("model"), "max_tokens:", body.get("max_tokens"), "tools:", len(body.get("tools", [])),
      {k: body[k] for k in ("thinking", "service_tier", "speed", "context_management", "inference_geo", "output_config") if k in body})
key = os.environ["ANTHROPIC_API_KEY"]
def send(label, b, h, path=rec["path"]):
    h = dict(h); h["x-api-key"] = key
    req = urllib.request.Request("https://api.anthropic.com" + path, data=json.dumps(b).encode(), headers=h, method="POST")
    try:
        r = urllib.request.urlopen(req); r.read(); print(f"{label}: {r.status}")
    except urllib.error.HTTPError as e:
        print(f"{label}: {e.code} {e.read()[:200].decode(errors='replace')}")
send("そのまま", body, headers)
betas = [b.strip() for b in headers.get("anthropic-beta", headers.get("Anthropic-Beta", "")).split(",") if b.strip()]
bk = next((k for k in headers if k.lower() == "anthropic-beta"), None)
for beta in betas:
    h = dict(headers); h[bk] = ",".join(x for x in betas if x != beta)
    send(f"beta から {beta} を外す", body, h)
if bk:
    h = dict(headers); del h[bk]; send("beta をすべて外す", body, h)
for k in ("speed", "service_tier", "context_management", "inference_geo", "thinking", "tools", "metadata"):
    if k in body:
        b = dict(body); del b[k]; send(f"本文から {k} を外す", b, headers)
