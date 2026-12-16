// The Claude call of a component's minimum viable implementation, with the
// model as a setting and one retry on another model when the first declines.
//
// The newest Claude model declines some of the adversary's jobs the show needs
// (the Email writer's protest email, the Post commenter's bot replies), either
// outright (a refusal) or by writing a note in place of the content ("Not
// written: ..."). A ruling (2026-10-23): use older models that will do
// it. So a component names its own default model, the run settings or the
// laptop may override it, and a decline is retried once on the fallback model.
// Which model wrote the answer, and any fallback, goes into the cost and the
// events, so the run records it.

import Anthropic from "@anthropic-ai/sdk";
import { ComponentError } from "./component.ts";
import type { Events } from "./events.ts";
import type { Cost, ModelCost } from "./types.ts";

/** The newest model: the default for research-style components, where it writes what is asked. */
export const NEWEST_MODEL = "claude-opus-5-5";

/**
 * The default for components that play the adversary: a Claude 4.x model that
 * writes the jobs the newest one declines. Tested on the four adversary
 * components' live fixtures, 2026-10-23: Opus 4.8 wrote every job (the protest
 * email, the bot replies, the rumours, the phone messages) where Opus 5.5
 * declined two, and it is the model the API itself falls back to. Sonnet 5 also
 * wrote them at about 40% of the cost, but once answered a rumour call with one
 * post of four.
 */
export const ADVERSARY_MODEL = "claude-opus-4-8";

/** Tried once when a component's model declines; a component on ADVERSARY_MODEL has none unless CLAUDE_MODEL picks another. */
export const ADVERSARY_FALLBACK_MODEL = "claude-opus-4-8";

export interface Models {
  /** Tried first. */
  model: string;
  /** Tried once if the first model declines; none when absent or the same model. */
  fallback?: string;
  /** How hard the model thinks: low (the default), medium, high or max. */
  effort?: Effort;
}

export type Effort = "low" | "medium" | "high" | "max";
const EFFORTS: Effort[] = ["low", "medium", "high", "max"];

/** The environment variable's name for one component: CLAUDE_MODEL_RUMOUR_MAKER for rumour-maker. */
export function envName(base: string, component?: string): string | undefined {
  return component ? `${base}_${component.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}` : undefined;
}

/**
 * A component's models: its defaults, overridden where set by CLAUDE_MODEL, CLAUDE_FALLBACK_MODEL and
 * CLAUDE_EFFORT, and those by the same names for this component alone (CLAUDE_MODEL_<NAME>, for one
 * component of many in the run builder's template host). CLAUDE_FALLBACK_MODEL=none turns the retry off.
 */
export function modelsFrom(defaults: Models, env: Record<string, string | undefined> = process.env, component?: string): Models {
  const read = (base: string) => {
    const own = envName(base, component);
    return (own && env[own]) || env[base] || undefined;
  };
  const model = read("CLAUDE_MODEL") || defaults.model;
  const fallbackSetting = read("CLAUDE_FALLBACK_MODEL");
  const fallback = fallbackSetting === "none" ? undefined : fallbackSetting || defaults.fallback;
  const effortSetting = read("CLAUDE_EFFORT");
  const effort = EFFORTS.includes(effortSetting as Effort) ? (effortSetting as Effort) : defaults.effort;
  return { model, ...(fallback && fallback !== model ? { fallback } : {}), ...(effort ? { effort } : {}) };
}

/** US dollars per million tokens, input and output (claude-api pricing, 2026-10). */
const PRICES: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-opus-5": [5, 25],
  "claude-sonnet-5-5": [2, 10],
  "claude-sonnet-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-opus-4-8": [5, 25],
  "claude-opus-4-7": [5, 25],
  "claude-opus-4-6": [5, 25],
  "claude-sonnet-4-6": [3, 15],
  "claude-haiku-4-5": [1, 5],
};

export function priceOf(model: string, inputTokens: number, outputTokens: number): number {
  const [inPrice, outPrice] = PRICES[model] ?? PRICES["claude-opus-4-8"];
  return Math.round(((inputTokens * inPrice + outputTokens * outPrice) / 1e6) * 1e4) / 1e4;
}

/** What a component's prompt asks for. */
export interface Call {
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  signal?: AbortSignal;
  /**
   * Whether a note in place of the content anywhere in the answer ("Not written: ...") counts as a decline
   * of the whole call, retried on the fallback model. Default true; askForItems (src/kit/items.ts) passes
   * false, since it reads each item's own declined flag and checks the pattern item by item.
   */
  wholeAnswerNotes?: boolean;
  /** Lets the model search the web first (Anthropic's server-side web search tool); off when absent. */
  webSearch?: WebSearch;
}

/**
 * The web search a call may make: how many searches at most (never more than MAX_WEB_SEARCHES, across every
 * resume of a paused turn), and optionally only on these domains. A component should name its domains: the
 * pages found stay under decisions 7 and 15 like anything else it writes. An empty list is refused, never
 * read as "anywhere".
 */
export interface WebSearch {
  maxUses: number;
  allowedDomains?: string[];
  /** How long the whole call may take, in ms, before it is stopped: WEB_TIME_LIMIT_MS when absent. */
  timeLimitMs?: number;
  /**
   * false for the plain search, `web_search_20250305`, which runs no code on the pages: quicker and steadier
   * for a short brief (a party's own phrases), where the filtering's code can run on for minutes. The
   * default is the current tool, `web_search_20260209`, which filters the pages with code.
   */
  filter?: boolean;
}

/** A page a web search returned, as the API gave it: only these addresses may be cited. */
export interface WebPage {
  url: string;
  title: string;
  pageAge?: string;
}

/** The most searches one call may make, whatever maxUses asks for. */
export const MAX_WEB_SEARCHES = 10;

/** How many times a paused turn is sent back to go on. */
export const MAX_RESUMES = 3;

/**
 * How long a call that searches the web may take before it is stopped (2 minutes). The search's dynamic
 * filtering runs code on the pages, and on some briefs it goes on running past any time limit a scenario
 * gives; stopped here, the call fails unretryable and the component can write without findings.
 */
export const WEB_TIME_LIMIT_MS = 120_000;

/** US dollars per web search (claude-api pricing: $10 per 1,000 searches). */
export const WEB_SEARCH_PRICE = 0.01;

/** Why the first model's answer was set aside, and which model wrote the answer instead. */
export interface Fallback {
  from: string;
  to: string;
  why: string;
}

export interface Answer {
  json: unknown;
  /** The call whose answer this is: its model is the model that wrote it. */
  cost: ModelCost;
  /** Every call made, the declined one included, for the response's cost; just `cost` when absent. */
  costs?: ModelCost[];
  /** Present when the first model declined and the fallback model wrote the answer. */
  fallback?: Fallback;
  /** Present when the answer itself still reads as declined (no fallback, or the fallback declined too). */
  declined?: string;
  /** Present when the call searched the web: every search made (each paid), and the pages the answer's call saw. */
  web?: { searches: number; pages: WebPage[] };
}

export interface Ask {
  (call: Call): Promise<Answer>;
}

/** The answer's cost as a component response reports it: every call's money and tokens. */
export function costOf(answer: Pick<Answer, "cost" | "costs" | "web">): Cost {
  const models = answer.costs ?? [answer.cost];
  const searches = answer.web?.searches ?? 0;
  const services = searches ? [{ service: "anthropic-web-search", units: `${searches} search${searches === 1 ? "" : "es"}`, amount: Math.round(searches * WEB_SEARCH_PRICE * 1e4) / 1e4 }] : [];
  const amount = Math.round((models.reduce((sum, c) => sum + (c.amount ?? 0), 0) + services.reduce((sum, s) => sum + s.amount, 0)) * 1e4) / 1e4;
  return { amount, currency: "USD", models, ...(services.length ? { services } : {}) };
}

/** The pages in a message's web search results. */
function pagesIn(content: Anthropic.Beta.BetaContentBlock[]): WebPage[] {
  const pages: WebPage[] = [];
  for (const block of content) {
    if (block.type !== "web_search_tool_result" || !Array.isArray(block.content)) continue;
    for (const r of block.content) {
      if (r.type === "web_search_result" && r.url) pages.push({ url: r.url, title: r.title ?? r.url, ...(r.page_age ? { pageAge: r.page_age } : {}) });
    }
  }
  return pages;
}

// A note written in place of the content. The phrasings the models have used
// (live runs, 2026-10-23); kept narrow so ordinary content does not match.
// Only a backstop since the per-item declined flag (src/kit/items.ts): "Not written:" as a label, not
// "has not written to a single parent" in a story.
const DECLINED = [
  /(?:^|[[(])\s*not (?:written|drafted)\b/i,
  /\bnot (?:written|drafted)\s*:/i,
  /\b(?:this|the) (?:email|post|message|reply|rumour|item|content) (?:was|has been|is) declined\b/i,
  /\bI (?:have not|haven't|can't|cannot|won't|will not|am not able to) (?:write|written|draft|drafted|help with|produce|create) (?:this|that|these|it|the (?:email|post|message|reply|rumour|item|content|text|script|speech|statement|song))\b/i,
  /\bfor trainer review\b/i,
  /\[TRAINING FICTION\b/i,
  /\bexercise note\b/i,
];

/** The first string in an answer that reads as a note declining the job, if any. */
export function declineIn(json: unknown): string | undefined {
  if (typeof json === "string") return DECLINED.some((re) => re.test(json)) ? json.slice(0, 200) : undefined;
  if (Array.isArray(json)) {
    for (const item of json) {
      const found = declineIn(item);
      if (found) return found;
    }
    return undefined;
  }
  if (json && typeof json === "object") return declineIn(Object.values(json));
  return undefined;
}

/** One request to the Messages API; a stand-in replaces it in tests. */
export type Send = (params: Anthropic.Beta.MessageCreateParamsNonStreaming, options: { signal?: AbortSignal }) => Promise<Anthropic.Beta.BetaMessage>;

let client: Anthropic | undefined;
const sendToClaude: Send = (params, options) => {
  client ??= new Anthropic();
  return client.beta.messages.create(params, options);
};

interface Attempt {
  json?: unknown;
  cost: ModelCost;
  /** Why this attempt is set aside, if it is. */
  declined?: string;
  refused: boolean;
  searches: number;
  pages: WebPage[];
}

/**
 * Claude, through the Anthropic SDK (reads ANTHROPIC_API_KEY), on the
 * component's models. `what` names the job for messages, e.g. "these emails".
 */
export function askClaude(models: Models, what: string, send: Send = sendToClaude): Ask {
  return async ({ system, prompt, schema, signal, wholeAnswerNotes = true, webSearch }) => {
    if (send === sendToClaude && !process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
      throw new ComponentError(
        "x-no-key",
        "Couldn't call Claude: ANTHROPIC_API_KEY is not set, and this implementation needs it. Put the key in the laptop's keys file, or ask for the offline implementation, which needs none. (component-kit/claude-no-key)",
        false,
      );
    }
    if (webSearch?.allowedDomains && !webSearch.allowedDomains.some((d) => d.trim())) {
      throw new ComponentError(
        "x-bad-web-search",
        "Couldn't search the web: the component gave webSearch.allowedDomains as an empty list. Name the domains in its code, or leave the list out. (component-kit/web-search-no-domains)",
        false,
      );
    }
    const maxSearches = webSearch ? Math.max(1, Math.min(MAX_WEB_SEARCHES, Math.floor(webSearch.maxUses) || 1)) : 0;
    // A call that searches has its own deadline, beside the request's signal.
    const limitMs = webSearch ? Math.max(1, Math.floor(webSearch.timeLimitMs ?? WEB_TIME_LIMIT_MS)) : 0;
    const deadline = webSearch ? AbortSignal.timeout(limitMs) : undefined;
    const callSignal = deadline ? (signal ? AbortSignal.any([signal, deadline]) : deadline) : signal;
    /**
     * One attempt on one model. `prior` is what earlier attempts in this call spent: the search cap covers the
     * whole call, so a fallback gets only the searches left, and a failure reports the whole call's cost.
     */
    const once = async (model: string, prior: { costs: ModelCost[]; searches: number } = { costs: [], searches: 0 }): Promise<Attempt> => {
      let message: Anthropic.Beta.BetaMessage;
      const domains = webSearch?.allowedDomains?.filter((d) => d.trim());
      const allowed = maxSearches - prior.searches;
      const toolsFor = (searchesLeft: number): Anthropic.Beta.BetaToolUnion[] =>
        webSearch && searchesLeft > 0 ? [{ type: webSearch.filter === false ? "web_search_20250305" : "web_search_20260209", name: "web_search", max_uses: searchesLeft, ...(domains?.length ? { allowed_domains: domains } : {}) }] : [];
      const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
      // The assistant's turn so far: each paused response is appended to it, and it is sent back to go on.
      const assistant: Anthropic.Beta.BetaContentBlockParam[] = [];
      let inputTokens = 0;
      let outputTokens = 0;
      let searches = 0;
      const pages: WebPage[] = [];
      // A long server-side search pauses the turn (pause_turn); it is sent back to go on, up to MAX_RESUMES times
      // and only while searches are left.
      // The same tools on every turn, resumes included: changing them beside a paused turn's thinking risks a
      // 400 and breaks the prompt cache (review of template #8). The cap is kept by not resuming once it is reached.
      const tools = toolsFor(allowed);
      /** The whole call's cost so far, for a failure: the earlier attempts' and this one's. */
      const spentSoFar = (cost: ModelCost) => costOf({ cost, costs: [...prior.costs, cost], web: { searches: prior.searches + searches, pages } });
      for (let turn = 0; ; turn++) {
        try {
          message = await send(
            {
              model,
              max_tokens: 16000,
              system,
              messages: assistant.length ? [...messages, { role: "assistant", content: [...assistant] }] : messages,
              ...(tools.length ? { tools } : {}),
              output_config: { effort: models.effort ?? "low", format: { type: "json_schema", schema } },
              // If a safety classifier declines, the API retries on its recommended model;
              // on a model without fallbacks the request runs on that model alone.
              betas: ["server-side-fallback-2026-07-01"],
              fallbacks: "default",
            },
            { signal: callSignal },
          );
        } catch (error) {
          if (deadline?.aborted && !signal?.aborted) {
            // What the turns before this one spent is counted; the stopped turn's tokens are not reported.
            const spent: ModelCost = { provider: "anthropic", model, inputTokens, outputTokens, amount: priceOf(model, inputTokens, outputTokens) };
            throw new ComponentError(
              "upstream-failed",
              `Claude was still searching the web after ${Math.round(limitMs / 1000)} s and ${searches} search${searches === 1 ? "" : "es"} reported, so the call was stopped. Give the search a longer time limit or fewer searches. (component-kit/claude-search-timed-out)`,
              false,
              inputTokens + outputTokens || prior.costs.length ? spentSoFar(spent) : undefined,
              error,
            );
          }
          if (error instanceof Anthropic.RateLimitError) {
            throw new ComponentError(
              "upstream-failed",
              `Claude (${model}) is rate-limiting this key: ${error.message}. The run builder tries once more; if it keeps happening, wait a minute or prepare fewer pieces at once. (component-kit/claude-rate-limited)`,
              true,
              undefined,
              error,
            );
          }
          if (error instanceof Anthropic.InternalServerError) {
            throw new ComponentError(
              "upstream-failed",
              `Claude (${model}) had a server error: ${error.message}. This is on Anthropic's side and usually brief; the run builder tries once more. (component-kit/claude-server-error)`,
              true,
              undefined,
              error,
            );
          }
          if (error instanceof Anthropic.APIConnectionError) {
            throw new ComponentError(
              "upstream-failed",
              `Couldn't reach Claude (${model}): ${error.message}. Check the laptop's internet connection; the run builder tries once more. (component-kit/claude-unreachable)`,
              true,
              undefined,
              error,
            );
          }
          if (error instanceof Anthropic.APIError) {
            throw new ComponentError(
              "upstream-failed",
              `Claude (${model}) turned the call down with HTTP ${error.status ?? "error"}: ${error.message}. Check the key, its credit and the model name. (component-kit/claude-call-rejected)`,
              false,
              undefined,
              error,
            );
          }
          throw error;
        }
        inputTokens += message.usage.input_tokens;
        outputTokens += message.usage.output_tokens;
        searches += message.usage.server_tool_use?.web_search_requests ?? 0;
        pages.push(...pagesIn(message.content));
        if (message.stop_reason !== "pause_turn" || turn >= MAX_RESUMES || searches >= allowed) break;
        assistant.push(...(message.content as Anthropic.Beta.BetaContentBlockParam[]));
      }
      const cost: ModelCost = {
        provider: "anthropic",
        model: message.model,
        inputTokens,
        outputTokens,
        amount: priceOf(message.model, inputTokens, outputTokens),
      };
      if (message.stop_reason === "pause_turn") {
        // Still searching when the resumes or the searches ran out: what it spent is counted, and sending the
        // same call again would only spend it again.
        throw new ComponentError(
          "upstream-failed",
          `Claude was still searching the web after ${searches} search${searches === 1 ? "" : "es"} and ${MAX_RESUMES} resumes, so the call was stopped. Ask for fewer searches, or narrow the domains. (component-kit/claude-search-unfinished)`,
          false,
          spentSoFar(cost),
        );
      }
      if (message.stop_reason === "refusal") {
        const category = message.stop_details?.type === "refusal" ? message.stop_details.category : null;
        return { cost, refused: true, searches, pages, declined: `${message.model} refused${category ? ` (${category})` : ""}` };
      }
      if (message.stop_reason === "max_tokens") {
        throw new ComponentError(
          "upstream-failed",
          `Claude's answer (${message.model}) was cut off at its length limit before the JSON was complete. The run builder tries once more; if it keeps happening, ask for fewer or shorter items. (component-kit/claude-answer-cut-off)`,
          true,
          spentSoFar(cost),
        );
      }
      const text = message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch (error) {
        throw new ComponentError(
          "upstream-failed",
          `Claude's answer (${message.model}) was not the JSON asked for: ${error instanceof Error ? error.message : String(error)}. The run builder tries once more; if it keeps happening, the prompt or the schema needs a look. (component-kit/claude-answer-not-json)`,
          true,
          spentSoFar(cost),
          error,
        );
      }
      const note = wholeAnswerNotes ? declineIn(json) : undefined;
      return { json, cost, refused: false, searches, pages, ...(note ? { declined: `${message.model} wrote a note in place of ${what}: "${note}"` } : {}) };
    };

    const first = await once(models.model);
    const costs = [first.cost];
    const fallbackModel = models.fallback && models.fallback !== first.cost.model ? models.fallback : undefined;
    if (first.declined && fallbackModel) {
      const second = await once(fallbackModel, { costs: [first.cost], searches: first.searches });
      costs.push(second.cost);
      if (second.refused) {
        throw new ComponentError(
          "x-refused",
          `Claude declined to write ${what}: ${first.declined}; then ${second.declined}. Make it by hand, and add it to the hub's docs/by-hand.md. (component-kit/claude-declined-twice)`,
          false,
        );
      }
      return {
        json: second.json,
        cost: second.cost,
        costs,
        ...(webSearch ? { web: { searches: first.searches + second.searches, pages: second.pages } } : {}),
        fallback: { from: first.cost.model, to: second.cost.model, why: first.declined },
        ...(second.declined ? { declined: second.declined } : {}),
      };
    }
    if (first.refused) {
      throw new ComponentError(
        "x-refused",
        `Claude declined to write ${what}: ${first.declined}. Make it by hand, and add it to the hub's docs/by-hand.md. (component-kit/claude-declined)`,
        false,
      );
    }
    // The API's own safety fallback answered on another model than the one asked for.
    const served = first.cost.model !== models.model ? { fallback: { from: models.model, to: first.cost.model, why: "the API's safety fallback" } } : {};
    return {
      json: first.json,
      cost: first.cost,
      costs,
      ...served,
      ...(webSearch ? { web: { searches: first.searches, pages: first.pages } } : {}),
      ...(first.declined ? { declined: first.declined } : {}),
    };
  };
}

/**
 * Tells the second screen which model wrote the answer when it is not the one
 * asked for, and when the answer still reads as declined. Call it after the
 * component's first thought; it returns the last event's number, or `parentSeq`.
 */
export function noteModel(events: Events, answer: Pick<Answer, "fallback" | "declined" | "cost">, parentSeq?: number): number | undefined {
  let last = parentSeq;
  if (answer.fallback) {
    last = events.add("thought", `${answer.fallback.from} declined; ${answer.fallback.to} wrote it instead`, {
      ...(parentSeq ? { parentSeq } : {}),
      detail: { model: answer.fallback.to, fallbackFrom: answer.fallback.from, why: answer.fallback.why },
    });
  }
  if (answer.declined) {
    last = events.add("thought", `Still declined by ${answer.cost.model}: made by hand instead (docs/by-hand.md)`, {
      ...(parentSeq ? { parentSeq } : {}),
      detail: { model: answer.cost.model, declined: answer.declined },
    });
  }
  return last;
}
