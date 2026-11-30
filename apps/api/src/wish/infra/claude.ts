import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlock as ContentBlock,
  BetaMessage,
  BetaMessageParam as MessageParam,
  BetaStopReason as StopReason,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { OUTPUT_SCHEMA, SYSTEM_PROMPT, userPrompt } from "../domain/suggestion";

// Claude API の呼び出し（腐敗防止層。docs/specs/T-76-wish-connect-place.md「Claude の呼び方」。土台は T-29）。
// domain は Claude を知らない。ここは「ひとこととエリア → 検索の結果の URL と、構造化出力の生の値」だけを返す

export type ClaudeCall = {
  apiKey: string;
  model: string;
  fetch: typeof fetch;
  signal: AbortSignal;
  message: string;
  area: string | null;
  /** 進み具合（Web検索が始まった・答えを書き始めた）。それぞれ多くて1回 */
  onProgress: (stage: "searching" | "choosing") => void;
};

export type ClaudeResult =
  | { kind: "ok"; output: unknown; searchUrls: string[]; usage: Usage }
  | { kind: "failed"; reason: FailureReason; status: number | null; stopReason: StopReason | null; usage: Usage | null };

export type FailureReason = "api_error" | "timeout" | "aborted" | "refusal" | "bad_output" | "incomplete";
export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  searches: number;
  /** 断られて、サーバーの側で別のモデルが続けたか（T-76 決めたこと8） */
  fallbackUsed: boolean;
};

const MAX_TOKENS = 4000;
const MAX_SEARCHES = 3;
/** pause_turn（サーバーのツールの途中で止まった）のとき、続きを頼む回数 */
const MAX_CONTINUATIONS = 1;
/** 断られたとき、サーバーの側で別のモデルに続けさせる（T-76 決めたこと8） */
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export async function searchCandidates(call: ClaudeCall): Promise<ClaudeResult> {
  // 宛先と資格情報は明示する（環境変数の ANTHROPIC_BASE_URL・ANTHROPIC_AUTH_TOKEN などを読ませない）。再試行は画面に任せる
  const client = new Anthropic({ apiKey: call.apiKey, baseURL: "https://api.anthropic.com", fetch: call.fetch, maxRetries: 0 });
  const messages: MessageParam[] = [{ role: "user", content: userPrompt(call.message, call.area) }];
  const sent = { searching: false, choosing: false };
  const progress = (stage: "searching" | "choosing") => {
    if (sent[stage]) return;
    sent[stage] = true;
    call.onProgress(stage);
  };
  const usage: Usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, searches: 0, fallbackUsed: false };
  const content: ContentBlock[] = [];

  for (let turn = 0; turn <= MAX_CONTINUATIONS; turn++) {
    let message: BetaMessage;
    try {
      const stream = client.beta.messages.stream(
        {
          ...fallbackParams(call.model),
          model: call.model,
          max_tokens: MAX_TOKENS,
          system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
          messages,
          tools: [webSearchTool(call.model)],
          output_config: { effort: "low", format: { type: "json_schema", schema: OUTPUT_SCHEMA } },
        },
        { signal: call.signal },
      );
      for await (const event of stream) {
        if (event.type !== "content_block_start") continue;
        if (event.content_block.type === "server_tool_use") progress("searching");
        // 答えの文（構造化出力）が始まった。途中の文（検査の前の URL）は画面に送らない
        if (event.content_block.type === "text") progress("choosing");
      }
      message = await stream.finalMessage();
    } catch (e) {
      return { kind: "failed", reason: failureOf(e, call.signal), status: statusOf(e), stopReason: null, usage };
    }
    usage.inputTokens += message.usage.input_tokens;
    usage.outputTokens += message.usage.output_tokens;
    usage.cacheReadTokens += message.usage.cache_read_input_tokens ?? 0;
    usage.cacheWriteTokens += message.usage.cache_creation_input_tokens ?? 0;
    usage.searches += message.usage.server_tool_use?.web_search_requests ?? 0;
    if (usedFallback(message)) usage.fallbackUsed = true;
    content.push(...message.content);
    if (message.stop_reason === "refusal") {
      return { kind: "failed", reason: "refusal", status: null, stopReason: message.stop_reason, usage };
    }
    if (message.stop_reason === "pause_turn") {
      messages.push({ role: "assistant", content: message.content });
      continue;
    }
    if (message.stop_reason !== "end_turn") {
      return { kind: "failed", reason: "incomplete", status: null, stopReason: message.stop_reason, usage };
    }
    // 別のモデルが続けたときは、区切り（fallback）より前の途中の文を答えに混ぜない
    let lastFallback = -1;
    content.forEach((b, i) => {
      if (b.type === "fallback") lastFallback = i;
    });
    const text = content
      .slice(lastFallback + 1)
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join("");
    let output: unknown;
    try {
      output = JSON.parse(lastJsonObject(text));
    } catch {
      return { kind: "failed", reason: "bad_output", status: null, stopReason: message.stop_reason, usage };
    }
    return { kind: "ok", output, searchUrls: searchUrlsOf(content), usage };
  }
  return { kind: "failed", reason: "incomplete", status: null, stopReason: "pause_turn", usage };
}

/**
 * Web検索のツール。Haiku は動的な絞り込みつきの版（web_search_20260209）を使えないので古い版、
 * それ以外のモデル（Sonnet・Opus など）は新しい版にする（docs/specs/T-29-wish-suggestion.md「Claude の呼び方」）
 */
export function webSearchTool(model: string) {
  const common = { name: "web_search" as const, max_uses: MAX_SEARCHES, user_location: { type: "approximate" as const, country: "JP" } };
  return model.startsWith("claude-haiku-")
    ? { type: "web_search_20250305" as const, ...common }
    : { type: "web_search_20260209" as const, ...common };
}

/** 断られたときの別のモデル。Haiku はこの仕組みを持たないので付けない（設定値で Haiku に戻しても動くように） */
export function fallbackParams(model: string) {
  return model.startsWith("claude-haiku-") ? {} : { betas: [FALLBACK_BETA], fallbacks: "default" as const };
}

/** 別のモデルが続けたか：応答の中の fallback の区切り、または usage の iterations の fallback_message */
function usedFallback(message: BetaMessage): boolean {
  return (
    message.content.some((b) => b.type === "fallback") ||
    (message.usage.iterations ?? []).some((i) => i.type === "fallback_message")
  );
}

/** 検索の結果に出てきた URL（エラーの結果は数えない） */
function searchUrlsOf(content: readonly ContentBlock[]): string[] {
  return content.flatMap((b) =>
    b.type === "web_search_tool_result" && Array.isArray(b.content) ? b.content.map((r) => r.url) : [],
  );
}

/** 検索の前後に短い文がはさまることがあるので、最後の `{` から始まる JSON を読む（構造化出力なら文全体が JSON） */
function lastJsonObject(text: string): string {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return trimmed;
  const at = trimmed.lastIndexOf('{"candidates"');
  return at >= 0 ? trimmed.slice(at) : trimmed;
}

function failureOf(e: unknown, signal: AbortSignal): FailureReason {
  if (signal.aborted) return signal.reason instanceof DOMException && signal.reason.name === "TimeoutError" ? "timeout" : "aborted";
  if (e instanceof Anthropic.APIConnectionTimeoutError) return "timeout";
  return "api_error";
}

const statusOf = (e: unknown) => (e instanceof Anthropic.APIError && typeof e.status === "number" ? e.status : null);
