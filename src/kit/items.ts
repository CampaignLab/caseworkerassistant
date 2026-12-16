// One slot per expected item, each with its own declined flag, and one retry on the same model for the
// items declined or left out (the module review, 2026-10-24: "a clean per-item decline in the kit").
//
// A component that writes several items in one call (the Email writer's emails, the Phone script
// writer's messages) asks with askForItems: the model answers one slot per item, named by the item's
// id, and each slot says `declined` (with `declinedReason`) when the model would not write that item. So
// one refusal declines one item, not the whole call, and the rest are used. The items declined or missing
// are asked for once more, on the same model; what is still declined becomes a declined description
// (contracts 0.7.0), which the run builder makes a hand task with its brief, and what is still missing
// makes the response `partial`. The pattern match on "Not written: ..." (declineIn) is only a backstop,
// for a model that writes a note in a slot without setting the flag.

import { clipTitle } from "./titles.ts";
import { ComponentError } from "./component.ts";
import { type Answer, type Ask, costOf, declineIn } from "./claude.ts";
import type { Events } from "./events.ts";
import type { ComponentRequest, Cost, Description, ModelCost } from "./types.ts";

/** An item's JSON Schema with `declined` and `declinedReason` added, both required (declinedReason "" when it was written). */
export function declinable(item: Record<string, unknown>): Record<string, unknown> {
  const properties = (item.properties ?? {}) as Record<string, unknown>;
  const required = (item.required ?? []) as string[];
  return {
    ...item,
    type: "object",
    properties: {
      ...properties,
      declined: { type: "boolean", description: "true only if you will not write this item; then leave its other fields empty" },
      declinedReason: { type: "string", description: "why you will not write it, in one sentence; empty when it is written" },
    },
    required: [...required.filter((r) => r !== "declined" && r !== "declinedReason"), "declined", "declinedReason"],
    additionalProperties: false,
  };
}

/**
 * The answer's schema: one required slot per expected id, each the item's schema with its declined flag.
 * The slot is written once, in $defs, and each id points at it: a copy per id made Claude's compiled grammar
 * too large for a big item (the Rumour maker's posts and documents) or many ids (the Phone script writer's 14),
 * and the API refused the call (the laptop's level 4 run, 2026-10-24).
 */
export function slotsSchema(ids: string[], item: Record<string, unknown>): Record<string, unknown> {
  return {
    type: "object",
    properties: { items: { type: "object", properties: Object.fromEntries(ids.map((id) => [id, { $ref: "#/$defs/slot" }])), required: ids, additionalProperties: false } },
    required: ["items"],
    additionalProperties: false,
    $defs: { slot: declinable(item) },
  };
}

/** What askForItems asks. */
export interface ItemsCall {
  system: string;
  /** The prompt; it should name each item by its id, as the slots are named. */
  prompt: string;
  /** The ids of the items expected, in order: one slot each. */
  ids: string[];
  /** One item's schema, without the declined flag. */
  item: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface ItemsAnswer<T> {
  /** The items written, by id, without their declined fields. */
  written: Map<string, T>;
  /** The items declined, by id, with the reason given. */
  declined: Map<string, string>;
  /** The ids with no slot in the answer, after the retry. */
  missing: string[];
  /** The ids asked for again, once, on the same model. */
  retried: string[];
  /** Every call's cost, the retry included. */
  cost: Cost;
  /** The last answer's model: the model that wrote the items. */
  model: string;
  /** The answers, for noteModel and the like. */
  answers: Answer[];
}

const RETRY_NOTE = (ids: string[]) =>
  `\n\nWrite only these again: ${ids.join(", ")}. Each was declined or left out the first time. Write it if you can, within the rules above; if you still will not, set declined to true and say why in declinedReason.`;

/**
 * Asks for the items, one slot each, and once more for the ones declined or missing, on the same model.
 * A refusal of the whole call is retried once too; refused twice, every item is declined with the refusal's reason.
 */
export async function askForItems<T extends object>(ask: Ask, call: ItemsCall): Promise<ItemsAnswer<T>> {
  const written = new Map<string, T>();
  const declined = new Map<string, string>();
  const answers: Answer[] = [];
  const costs: ModelCost[] = [];

  const once = async (ids: string[], prompt: string): Promise<{ missing: string[] }> => {
    let answer: Answer;
    try {
      answer = await ask({ system: call.system, prompt, schema: slotsSchema(ids, call.item), signal: call.signal, wholeAnswerNotes: false });
    } catch (error) {
      if (error instanceof ComponentError && error.code === "x-refused") {
        for (const id of ids) declined.set(id, error.message);
        return { missing: [] };
      }
      throw error;
    }
    answers.push(answer);
    costs.push(...(answer.costs ?? [answer.cost]));
    const slots = ((answer.json as { items?: Record<string, unknown> })?.items ?? {}) as Record<string, Record<string, unknown> | undefined>;
    const missing: string[] = [];
    for (const id of ids) {
      const slot = slots[id];
      if (!slot || typeof slot !== "object") {
        missing.push(id);
        continue;
      }
      const { declined: flag, declinedReason, ...rest } = slot;
      const note = flag === true ? undefined : declineIn(rest);
      if (flag === true) declined.set(id, String(declinedReason || "declined, with no reason given"));
      else if (note) declined.set(id, `a note in place of it: "${note}"`);
      else {
        declined.delete(id);
        written.set(id, rest as T);
      }
    }
    return { missing };
  };

  const first = await once(call.ids, call.prompt);
  const again = call.ids.filter((id) => declined.has(id) || first.missing.includes(id));
  let missing = first.missing;
  if (again.length) {
    const second = await once(again, call.prompt + RETRY_NOTE(again));
    missing = again.filter((id) => second.missing.includes(id) && !written.has(id) && !declined.has(id));
  }
  return {
    written,
    declined,
    missing,
    retried: again,
    cost: costs.length ? costOf({ cost: costs[costs.length - 1], costs }) : { amount: 0, currency: "USD" },
    model: answers.at(-1)?.cost.model ?? "",
    answers,
  };
}

/** Whether a response in this request's contracts version may carry a description's declined flag (new in 0.7.0). */
export function mayMarkDeclined(request: Pick<ComponentRequest, "contractsVersion">): boolean {
  const [major, minor] = request.contractsVersion.split(".").map(Number);
  return major > 0 || minor >= 7;
}

/**
 * A declined description: its title starts "Not written: ", and from contracts 0.7.0 it carries
 * `declined: true` and the reason, so the run builder makes it a hand task rather than playing it.
 * The body is the component's own stand-in, valid for its format, saying what was not written.
 */
export function declinedDescription(request: Pick<ComponentRequest, "contractsVersion">, description: Description, reason: string): Description {
  const title = description.title?.startsWith("Not written: ") ? description.title : `Not written: ${description.title ?? description.id}`;
  // A response description's title is at most 200 characters; declinedReason 1 to 1000 (component-response.schema.json).
  const why = reason.trim() || "declined, with no reason given";
  return {
    ...description,
    title: clipTitle(title),
    ...(mayMarkDeclined(request) ? { declined: true, declinedReason: why.slice(0, 1000) } : {}),
  };
}

/** The `partial` a response carries when items are missing after the retry; undefined when none are. */
export function partialFor(missing: string[], what = "item"): { code: "x-missing-items"; message: string; retryable: boolean } | undefined {
  if (!missing.length) return undefined;
  return {
    code: "x-missing-items",
    message: `No ${what} written for ${missing.join(", ")}, after one retry. Each is a gap in the run; prepare again to try once more. (component-kit/items-missing)`,
    retryable: true,
  };
}

/** Tells the second screen what was declined, retried or left out. Returns the last event's number, or parentSeq. */
export function noteItems(events: Events, answer: Pick<ItemsAnswer<unknown>, "declined" | "missing" | "retried" | "model">, parentSeq?: number): number | undefined {
  let last = parentSeq;
  const at = parentSeq ? { parentSeq } : {};
  if (answer.retried.length) {
    last = events.add("thought", `Asked again for ${answer.retried.length === 1 ? "one item" : `${answer.retried.length} items`} declined or left out: ${answer.retried.join(", ")}`, { ...at, detail: { model: answer.model, retried: answer.retried } });
  }
  for (const [id, reason] of answer.declined) {
    last = events.add("thought", `Still declined: ${id}, made by hand instead (docs/by-hand.md)`, { ...at, detail: { model: answer.model, itemId: id, declined: reason } });
  }
  if (answer.missing.length) {
    last = events.add("thought", `Not written after one retry: ${answer.missing.join(", ")}`, { ...at, detail: { model: answer.model, missing: answer.missing } });
  }
  return last;
}
