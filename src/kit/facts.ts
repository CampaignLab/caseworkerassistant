// The request's facts as a prompt gives them (the module review, 2026-10-24): the dossier library's
// export carries unchecked facts beside checked ones, so each unchecked fact is marked, and a rejected
// one is left out.

import type { Fact } from "./types.ts";

/** Whether a fact has been checked, by a person or by its source; a fact with no check is unchecked. */
export function isChecked(fact: Pick<Fact, "check">): boolean {
  const status = fact.check?.status;
  return status === "checked" || status === "corrected";
}

/** The facts a prompt may use: all but the rejected ones. */
export function usableFacts<F extends Pick<Fact, "check">>(facts: F[]): F[] {
  return facts.filter((f) => f.check?.status !== "rejected");
}

/**
 * The facts as plain text for a model's prompt, one a line, each unchecked one marked "(unchecked)"; empty when
 * there are none. `heading` replaces the first line.
 */
export function factsFor(facts: Pick<Fact, "claim" | "value" | "check">[], heading?: string): string {
  const usable = usableFacts(facts);
  if (!usable.length) return "";
  const anyUnchecked = usable.some((f) => !isChecked(f));
  const first =
    heading ??
    (anyUnchecked
      ? "Facts you may use. Those marked (unchecked) are not yet checked by a person or by their source: use them only as the story or a source states them, never as certain."
      : "Checked facts you may use:");
  const value = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
  return [first, ...usable.map((f) => `- ${f.claim}: ${value(f.value)}${isChecked(f) ? "" : " (unchecked)"}`)].join("\n");
}
