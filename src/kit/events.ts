// Records a component's events, numbered from 1 with no gaps, as the contract
// asks. The run builder renumbers them into the run's log.

import type { Actor, Event } from "./types.ts";

type Extra = Omit<Event, "runId" | "seq" | "at" | "by" | "kind" | "summary">;

export class Events {
  readonly list: Event[] = [];

  constructor(
    private readonly runId: string,
    private readonly by: Actor,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Adds an event and returns its number, to use as a later event's parentSeq. */
  add(kind: string, summary: string, extra: Extra = {}): number {
    const seq = this.list.length + 1;
    this.list.push({
      runId: this.runId,
      seq,
      at: this.now().toISOString().replace(/\.\d{3}Z$/, "Z"),
      by: this.by,
      kind,
      summary: summary.length > 280 ? summary.slice(0, 279) + "…" : summary,
      ...extra,
    });
    return seq;
  }
}
