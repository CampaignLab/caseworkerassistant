// A request's context (contracts 0.5.0): the earlier outputs of the run this call
// is given, so a component can read what the components before it wrote.

import { readFileSync } from "node:fs";
import type { Events } from "./events.ts";
import type { ComponentRequest, ContextItem } from "./types.ts";
import { whyText } from "./why.ts";

/**
 * The description formats this component reads from a request's context, as its component.json lists them
 * (`context.formats`); none when it lists none. Read once, at the repository's root.
 */
export function contextFormats(descriptorUrl: URL = new URL("../../component.json", import.meta.url)): string[] {
  const key = descriptorUrl.href;
  let formats = formatsRead.get(key);
  if (!formats) {
    const descriptor = JSON.parse(readFileSync(descriptorUrl, "utf8")) as { context?: { formats?: string[] } };
    formats = descriptor.context?.formats ?? [];
    formatsRead.set(key, formats);
  }
  return formats;
}
const formatsRead = new Map<string, string[]>();

/** The request's context items in the formats this component's component.json lists. */
export function contextIn(request: ComponentRequest): ContextItem[] {
  return contextOf(request, ...contextFormats());
}

/** The request's context items in the given formats (`video-description/0.2.0`), or all of them when none are given. */
export function contextOf(request: ComponentRequest, ...formats: string[]): ContextItem[] {
  const items = request.context ?? [];
  return formats.length ? items.filter((item) => formats.includes(item.description.format)) : items;
}

/**
 * Context items as plain text to add to a model's prompt: "the story so far", one item after another. From kit 0.5.0
 * it leads with the request's why, when it has one (contracts 0.44.0; whyText), so every component that puts the story
 * so far in its prompt is given the why, with or without context. Empty when there are no items and no why; without a
 * why, exactly what it was before.
 */
export function storySoFar(items: ContextItem[]): string {
  const story = items.length
    ? "The story so far: earlier outputs of this run, given so this follows on from them. They are what was said in the story, not checked facts: take no new names, numbers or allegations from them as true.\n\n" + items
        .map((item) => {
          const by = item.by.implementation ? `${item.by.name} (${item.by.implementation})` : item.by.name;
          return `### ${item.title ?? item.id}\nid: ${item.id}; written by ${by}; format ${item.description.format}\n${JSON.stringify(item.description.body, null, 2)}`;
        })
        .join("\n\n")
    : "";
  return [whyText(), story].filter(Boolean).join("\n\n");
}

/** Records that the component read these items, as a `thought` event whose refs name them, so the second screen can show it. Returns its number, or undefined when there are none. */
export function noteRead(events: Events, items: ContextItem[], summary?: string): number | undefined {
  if (!items.length) return undefined;
  const titles = items.map((item) => item.title ?? item.id).join("; ");
  return events.add("thought", summary ?? `Read what came before: ${titles}`, { refs: { assets: items.map((item) => item.id) } });
}
