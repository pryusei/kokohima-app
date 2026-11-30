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
uk = next(k for k in headers if k.lower() == "user-agent")
betas = [b for b in headers[bk].split(",") if b]
nodisp = json.loads(json.dumps(body)); nodisp["thinking"]["display"] = "omitted"
h_beta = dict(headers); h_beta[bk] = ",".join(b for b in betas if b != "thinking-display-updates-2026-08-18")
h_ua = dict(headers); h_ua[uk] = CLI_HEADERS["User-Agent"]
h_both = dict(h_beta); h_both[uk] = CLI_HEADERS["User-Agent"]
send("A：User-Agent だけ単独の値", body, h_ua)
send("B：thinking の表示の機能だけ外す", nodisp, h_beta)
send("C：A と B の両方", nodisp, h_both)
h_ua2 = dict(headers); h_ua2[uk] = "claude-cli/2.1.332 (external, agent-sdk/0.3.332)"
send("D：User-Agent から claude-code-github-action だけ外す", body, h_ua2)
