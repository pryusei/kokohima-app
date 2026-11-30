# 診断用（マージしない）。claude-code-action の要求を、通った単独の Claude Code の要求（4回目の記録）と比べ、違う値を1つずつ差し替えて送り直す
import glob, json, os, urllib.request, urllib.error
CLI_HEADERS = {"User-Agent": "claude-cli/2.1.332 (external, sdk-cli)", "x-app": "cli",
  "anthropic-beta": "claude-code-20250219,interleaved-thinking-2025-05-14,context-management-2025-06-27,per-turn-control-2026-07-01,mid-conversation-tool-changes-2026-07-01,inline-tools-2026-09-15,advisor-tool-2026-03-01,thinking-token-count-2026-05-13,advanced-tool-use-2025-11-20,effort-2025-11-24"}
files = sorted(glob.glob("/tmp/req*.json"), key=lambda p: int(p[8:-5]))
if not files: print("記録した要求がない"); raise SystemExit
recs = [json.load(open(f)) for f in files]
for f, r in zip(files, recs): print(f, r["path"], r["body"].get("model"), "max_tokens", r["body"].get("max_tokens"), "bytes", len(json.dumps(r["body"])))
rec = max(recs, key=lambda r: len(json.dumps(r["body"])))
body, headers = rec["body"], rec["headers"]
print("headers:", json.dumps(headers, ensure_ascii=False))
print("body の項目:", sorted(body.keys()))
print({k: body[k] for k in ("model", "max_tokens", "thinking", "context_management", "output_config", "metadata", "service_tier", "speed") if k in body})
key = os.environ["ANTHROPIC_API_KEY"]
def send(label, b, h):
    h = dict(h); h["x-api-key"] = key
    req = urllib.request.Request("https://api.anthropic.com" + rec["path"], data=json.dumps(b).encode(), headers=h, method="POST")
    try:
        r = urllib.request.urlopen(req); r.read(); print(f"{label}: {r.status}")
    except urllib.error.HTTPError as e:
        print(f"{label}: {e.code} {e.read()[:220].decode(errors='replace')}")
send("アクションの要求をそのまま", body, headers)
bk = next(k for k in headers if k.lower() == "anthropic-beta")
betas = [b for b in headers[bk].split(",") if b]
print("tools:", [t.get("name") for t in body.get("tools", [])])
print("system の大きさ:", [len(json.dumps(x)) for x in body.get("system", [])] if isinstance(body.get("system"), list) else len(body.get("system", "")))
print("messages の大きさ:", [len(json.dumps(m)) for m in body.get("messages", [])])
h = dict(headers); h[bk] = ",".join(b for b in betas if b != "thinking-display-updates-2026-08-18")
b = json.loads(json.dumps(body)); b["thinking"]["display"] = "omitted"
send("thinking.display を omitted にし、beta thinking-display-updates を外す", b, h)
b = dict(body); del b["thinking"]; send("thinking を外す", b, headers)
b = dict(body); b["system"] = "You are Claude Code."; send("system を短い1文にする", b, headers)
b = dict(body); b["tools"] = []; send("tools を空にする", b, headers)
b = dict(body); b["messages"] = [{"role": "user", "content": "OK"}]; send("messages を OK の1つにする", b, headers)
b = dict(body); b["model"] = "claude-haiku-5-5"; send("model を claude-haiku-5-5 にする", b, headers)
