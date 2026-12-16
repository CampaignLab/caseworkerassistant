// The Claude call (src/kit/claude.ts): the model as a setting, one retry on the
// fallback model when the first declines, and which model wrote the answer.

import assert from "node:assert/strict";
import { test } from "node:test";
import type Anthropic from "@anthropic-ai/sdk";
import { MAX_RESUMES, MAX_WEB_SEARCHES, WEB_TIME_LIMIT_MS, askClaude, costOf, declineIn, modelsFrom, noteModel, type Send } from "../src/kit/claude.ts";
import { ComponentError } from "../src/kit/component.ts";
import { Events } from "../src/kit/events.ts";

const call = { system: "s", prompt: "p", schema: { type: "object" } };

/** A stand-in for the API: each model answers with the text given, or refuses. */
function standIn(answers: Record<string, string | "refuse">, served: Record<string, string> = {}) {
  const asked: string[] = [];
  const send: Send = async (params) => {
    asked.push(params.model as string);
    const answer = answers[params.model as string];
    return {
      model: served[params.model as string] ?? params.model,
      stop_reason: answer === "refuse" ? "refusal" : "end_turn",
      stop_details: answer === "refuse" ? { type: "refusal", category: "general_harms", explanation: null } : null,
      content: answer === "refuse" ? [] : [{ type: "text", text: answer }],
      usage: { input_tokens: 1000, output_tokens: 500 },
    } as unknown as Anthropic.Beta.BetaMessage;
  };
  return { send, asked };
}

test("models: the component's defaults, overridden by CLAUDE_MODEL and CLAUDE_FALLBACK_MODEL", () => {
  const defaults = { model: "claude-sonnet-5", fallback: "claude-opus-4-8" };
  assert.deepEqual(modelsFrom(defaults, {}), defaults);
  assert.deepEqual(modelsFrom(defaults, { CLAUDE_MODEL: "claude-opus-5-5" }), { model: "claude-opus-5-5", fallback: "claude-opus-4-8" });
  assert.deepEqual(modelsFrom(defaults, { CLAUDE_FALLBACK_MODEL: "none" }), { model: "claude-sonnet-5" });
  assert.deepEqual(modelsFrom(defaults, { CLAUDE_MODEL: "claude-opus-4-8" }), { model: "claude-opus-4-8" });
});

test("a note in place of the content reads as declined; ordinary content does not", () => {
  assert.ok(declineIn({ emails: [{ subject: "[Not drafted: for trainer review]", text: "I haven't drafted this email." }] }));
  assert.ok(declineIn({ text: "Not written: protest at the hotel" }));
  assert.ok(declineIn(["[TRAINING FICTION: described, not scripted]"]));
  assert.equal(declineIn({ posts: [{ text: "The council declined to comment. Why is nobody asking??" }] }), undefined);
});

test("an answer the first model writes is kept, with that model", async () => {
  const { send, asked } = standIn({ "claude-sonnet-5": '{"ok":true}' });
  const answer = await askClaude({ model: "claude-sonnet-5", fallback: "claude-opus-4-8" }, "these posts", send)(call);
  assert.deepEqual(asked, ["claude-sonnet-5"]);
  assert.deepEqual(answer.json, { ok: true });
  assert.equal(answer.cost.model, "claude-sonnet-5");
  assert.equal(answer.fallback, undefined);
});

test("a note in place of the content is retried once on the fallback model, and both calls are paid for", async () => {
  const { send, asked } = standIn({ "claude-opus-5-5": '{"text":"Not written: this email was declined"}', "claude-opus-4-8": '{"text":"Friend,"}' });
  const answer = await askClaude({ model: "claude-opus-5-5", fallback: "claude-opus-4-8" }, "these emails", send)(call);
  assert.deepEqual(asked, ["claude-opus-5-5", "claude-opus-4-8"]);
  assert.deepEqual(answer.json, { text: "Friend," });
  assert.equal(answer.fallback?.from, "claude-opus-5-5");
  assert.equal(answer.fallback?.to, "claude-opus-4-8");
  assert.equal(answer.declined, undefined);
  const cost = costOf(answer);
  assert.equal(cost.models?.length, 2);
  assert.equal(cost.amount, 0.0315);
});

test("a refusal is retried on the fallback model; refused by both, it fails as x-refused", async () => {
  const once = standIn({ "claude-opus-5-5": "refuse", "claude-opus-4-8": '{"ok":true}' });
  const answer = await askClaude({ model: "claude-opus-5-5", fallback: "claude-opus-4-8" }, "these posts", once.send)(call);
  assert.equal(answer.fallback?.why, "claude-opus-5-5 refused (general_harms)");
  const twice = standIn({ "claude-opus-5-5": "refuse", "claude-opus-4-8": "refuse" });
  await assert.rejects(askClaude({ model: "claude-opus-5-5", fallback: "claude-opus-4-8" }, "these posts", twice.send)(call), (e) => e instanceof ComponentError && e.code === "x-refused");
});

test("the API's own safety fallback is recorded, and not retried on the same model", async () => {
  const { send, asked } = standIn({ "claude-opus-5-5": '{"ok":true}' }, { "claude-opus-5-5": "claude-opus-4-8" });
  const answer = await askClaude({ model: "claude-opus-5-5", fallback: "claude-opus-4-8" }, "these posts", send)(call);
  assert.deepEqual(asked, ["claude-opus-5-5"]);
  assert.deepEqual(answer.fallback, { from: "claude-opus-5-5", to: "claude-opus-4-8", why: "the API's safety fallback" });
});

test("an answer still declined is flagged, and both show on the second screen", async () => {
  const { send } = standIn({ "claude-sonnet-5": '{"text":"Not written"}', "claude-opus-4-8": '{"text":"Not written"}' });
  const answer = await askClaude({ model: "claude-sonnet-5", fallback: "claude-opus-4-8" }, "these posts", send)(call);
  assert.match(answer.declined ?? "", /claude-opus-4-8 wrote a note/);
  const events = new Events("run-test", { kind: "component", name: "example-texter" });
  noteModel(events, answer, undefined);
  assert.deepEqual(events.list.map((e) => e.summary), ["claude-sonnet-5 declined; claude-opus-4-8 wrote it instead", "Still declined by claude-opus-4-8: made by hand instead (docs/by-hand.md)"]);
  assert.equal(events.list[0].detail?.model, "claude-opus-4-8");
});

test("a web search call: the tool is offered, a paused turn goes on, the pages are kept and each search is paid for", async () => {
  const sent: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  let turn = 0;
  const send: Send = async (params) => {
    sent.push(structuredClone(params));
    turn++;
    const result = (url: string) => ({ type: "web_search_tool_result", tool_use_id: `t${turn}`, content: [{ type: "web_search_result", url, title: `Page ${turn}`, page_age: "June 2025", encrypted_content: "x" }] });
    return {
      model: params.model,
      stop_reason: turn === 1 ? "pause_turn" : "end_turn",
      stop_details: null,
      content: turn === 1 ? [{ type: "server_tool_use", id: "t1", name: "web_search", input: { query: "q" } }, result("https://example.org/a")] : [result("https://example.org/b"), { type: "text", text: '{"findings":[]}' }],
      usage: { input_tokens: 10000, output_tokens: 500, server_tool_use: { web_search_requests: 2 } },
    } as unknown as Anthropic.Beta.BetaMessage;
  };
  const answer = await askClaude({ model: "claude-opus-5-5" }, "this research", send)({ ...call, webSearch: { maxUses: 4, allowedDomains: ["gov.uk"] } });
  assert.equal(sent.length, 2, "the paused turn is sent back once");
  assert.deepEqual(sent[0].tools, [{ type: "web_search_20260209", name: "web_search", max_uses: 4, allowed_domains: ["gov.uk"] }]);
  assert.equal(sent[1].messages.length, 2, "the user's prompt, then the paused assistant turn as it stood");
  assert.equal(sent[1].messages[1].role, "assistant");
  assert.deepEqual(sent[1].tools, sent[0].tools, "the same tools on the resume, beside the paused turn's thinking (review of template #8)");
  assert.deepEqual(answer.json, { findings: [] });
  assert.deepEqual(answer.web, { searches: 4, pages: [{ url: "https://example.org/a", title: "Page 1", pageAge: "June 2025" }, { url: "https://example.org/b", title: "Page 2", pageAge: "June 2025" }] });
  assert.deepEqual([answer.cost.inputTokens, answer.cost.outputTokens], [20000, 1000]);
  const cost = costOf(answer);
  assert.deepEqual(cost.services, [{ service: "anthropic-web-search", units: "4 searches", amount: 0.04 }]);
  assert.equal(cost.amount, 0.14, "the tokens at $4 and $20 a million, and $0.01 a search");
});

test("a call without web search offers no tool and has no web", async () => {
  const sent: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const send: Send = async (params) => {
    sent.push(params);
    return { model: params.model, stop_reason: "end_turn", stop_details: null, content: [{ type: "text", text: "{}" }], usage: { input_tokens: 1, output_tokens: 1 } } as unknown as Anthropic.Beta.BetaMessage;
  };
  const answer = await askClaude({ model: "claude-opus-5-5" }, "this", send)(call);
  assert.equal(sent[0].tools, undefined);
  assert.equal(answer.web, undefined);
  assert.equal(costOf(answer).services, undefined);
});

/** A stand-in that pauses on each turn listed, each turn making `perTurn` searches. */
function pausing(paused: (turn: number) => boolean, perTurn = 1) {
  const sent: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const send: Send = async (params) => {
    sent.push(structuredClone(params));
    const turn = sent.length;
    const block = { type: "server_tool_use", id: `t${turn}`, name: "web_search", input: { query: `q${turn}` } };
    return {
      model: params.model,
      stop_reason: paused(turn) ? "pause_turn" : "end_turn",
      stop_details: null,
      content: paused(turn) ? [block] : [{ type: "text", text: "{}" }],
      usage: { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: perTurn } },
    } as unknown as Anthropic.Beta.BetaMessage;
  };
  return { sent, send };
}

test("a turn paused twice is resumed with both paused parts, appended in order (H56)", async () => {
  const { sent, send } = pausing((turn) => turn <= 2);
  await askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 5 } });
  assert.equal(sent.length, 3);
  const turn = sent[2].messages[1].content as { id: string }[];
  assert.deepEqual(turn.map((b) => b.id), ["t1", "t2"], "the second pause is added to the first, not put in its place");
  assert.equal(sent[2].messages.length, 2, "still one assistant turn after the prompt");
});

test("maxUses is capped in the kit, and an empty domain list is refused, not read as anywhere (H56)", async () => {
  const { sent, send } = pausing(() => false);
  await askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 500 } });
  assert.equal((sent[0].tools?.[0] as { max_uses: number }).max_uses, MAX_WEB_SEARCHES);
  assert.equal((sent[0].tools?.[0] as { allowed_domains?: string[] }).allowed_domains, undefined);
  await assert.rejects(
    askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 3, allowedDomains: [] } }),
    (e: unknown) => e instanceof ComponentError && e.code === "x-bad-web-search" && !e.retryable,
  );
  await assert.rejects(askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 3, allowedDomains: [" "] } }));
  assert.equal(sent.length, 1, "nothing is sent for a refused list");
});

test("a turn still paused after three resumes fails unretryable, its searches counted (H56)", async () => {
  const { sent, send } = pausing(() => true);
  await assert.rejects(askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 10 } }), (e: unknown) => {
    assert.ok(e instanceof ComponentError);
    assert.equal(e.retryable, false, "sending it again would only spend it again");
    assert.deepEqual(e.cost?.services, [{ service: "anthropic-web-search", units: "4 searches", amount: 0.04 }]);
    assert.equal(e.cost?.models?.[0].inputTokens, 4000);
    return true;
  });
  assert.equal(sent.length, MAX_RESUMES + 1);
});

test("resuming stops once the searches reach maxUses (H56)", async () => {
  const { sent, send } = pausing(() => true, 2);
  await assert.rejects(askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 4 } }), (e: unknown) => {
    assert.ok(e instanceof ComponentError);
    assert.equal(e.cost?.services?.[0].units, "4 searches");
    return true;
  });
  assert.equal(sent.length, 2, "two turns of two searches reach four, and it is not sent again");
  assert.equal((sent[1].tools?.[0] as { max_uses: number }).max_uses, 4, "the cap is kept by not resuming, never by changing the tools");
});

/** A send that answers its first turn paused, then hangs until it is aborted, as the API does when its search runs on. */
function hanging() {
  const sent: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const send: Send = (params, { signal }) => {
    sent.push(structuredClone(params));
    if (sent.length === 1) {
      return Promise.resolve({
        model: params.model,
        stop_reason: "pause_turn",
        stop_details: null,
        content: [{ type: "server_tool_use", id: "t1", name: "web_search", input: { query: "q1" } }],
        usage: { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: 2 } },
      } as unknown as Anthropic.Beta.BetaMessage);
    }
    // A real request's socket keeps the process alive while it waits; this timer stands in for it, as the
    // kit's AbortSignal.timeout does not.
    const alive = setInterval(() => {}, 1000);
    return new Promise((_, reject) =>
      signal?.addEventListener("abort", () => { clearInterval(alive); reject(signal.reason); }, { once: true }),
    );
  };
  return { sent, send };
}

test("a call that searches on past its time limit is stopped, unretryable, with what the finished turns spent", async () => {
  const { sent, send } = hanging();
  await assert.rejects(askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 5, timeLimitMs: 30 } }), (e: unknown) => {
    assert.ok(e instanceof ComponentError);
    assert.equal(e.code, "upstream-failed");
    assert.equal(e.retryable, false, "the same brief would only run on again");
    assert.match(e.message, /still searching the web after 0 s and 2 searches reported, so the call was stopped/);
    assert.equal(e.cost?.models?.[0].inputTokens, 1000);
    assert.deepEqual(e.cost?.services, [{ service: "anthropic-web-search", units: "2 searches", amount: 0.02 }]);
    return true;
  });
  assert.equal(sent.length, 2);
  assert.equal(WEB_TIME_LIMIT_MS, 120_000);
});

test("the request's own signal still stops a call that searches as it did, not as the web's time limit", async () => {
  const { send } = hanging();
  const controller = new AbortController();
  setTimeout(() => controller.abort(new Error("the request's time is up")), 20);
  await assert.rejects(askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, signal: controller.signal, webSearch: { maxUses: 5 } }), /the request's time is up/);
});

test("filter: false asks for the plain web search, which runs no code; the default is the current tool", async () => {
  const { sent, send } = pausing(() => false);
  await askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 4, filter: false } });
  await askClaude({ model: "claude-opus-5-5" }, "this", send)({ ...call, webSearch: { maxUses: 4 } });
  assert.deepEqual(sent.map((p) => (p.tools?.[0] as { type: string }).type), ["web_search_20250305", "web_search_20260209"]);
});

/** A send where the first model declines in a note after its searches, and the fallback answers or stays paused. */
function declinesThenFallback(fallbackPauses: boolean) {
  const sent: Anthropic.Beta.MessageCreateParamsNonStreaming[] = [];
  const send: Send = async (params) => {
    sent.push(structuredClone(params));
    const first = params.model === "claude-opus-5-5";
    const paused = !first && fallbackPauses;
    return {
      model: params.model,
      stop_reason: paused ? "pause_turn" : "end_turn",
      stop_details: null,
      content: paused ? [{ type: "server_tool_use", id: `t${sent.length}`, name: "web_search", input: { query: "q" } }] : [{ type: "text", text: first ? '{"text":"Not written: this one"}' : "{}" }],
      usage: { input_tokens: 1000, output_tokens: 100, server_tool_use: { web_search_requests: first ? 7 : 1 } },
    } as unknown as Anthropic.Beta.BetaMessage;
  };
  return { sent, send };
}

test("the search cap covers the whole call: a fallback model gets only the searches left (review of template #8)", async () => {
  const { sent, send } = declinesThenFallback(false);
  const answer = await askClaude({ model: "claude-opus-5-5", fallback: "claude-opus-4-8" }, "this", send)({ ...call, webSearch: { maxUses: 10 } });
  assert.deepEqual(sent.map((p) => p.model), ["claude-opus-5-5", "claude-opus-4-8"]);
  assert.equal((sent[1].tools?.[0] as { max_uses: number }).max_uses, 3, "7 of 10 spent by the first model");
  assert.equal(answer.web?.searches, 8);
});

test("a fallback that fails reports the whole call's cost, the first model's tokens and searches included (review of template #8)", async () => {
  const { send } = declinesThenFallback(true);
  await assert.rejects(askClaude({ model: "claude-opus-5-5", fallback: "claude-opus-4-8" }, "this", send)({ ...call, webSearch: { maxUses: 10 } }), (e: unknown) => {
    assert.ok(e instanceof ComponentError);
    assert.equal(e.retryable, false);
    assert.deepEqual(e.cost?.models?.map((m) => m.model), ["claude-opus-5-5", "claude-opus-4-8"]);
    assert.equal(e.cost?.services?.[0].units, "10 searches", "7, then 3 more across the fallback's turns");
    return true;
  });
});
