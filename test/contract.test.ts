// The checks every component passes, whatever it does. Copied unchanged into
// each component; a component adds its own tests beside it.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { component } from "../src/component.ts";
import { makeHandler, versionBelow } from "../src/kit/component.ts";
import { checkDescriptor, contractsVersion, contractsVersions } from "../src/kit/contract.ts";
import { createServer } from "node:http";
import { listener, serve } from "../src/kit/server.ts";
import type { ComponentRequest, ComponentResponse } from "../src/kit/types.ts";

const handle = makeHandler(component);
const { descriptor } = component;
// fixtures/*.json are requests answered without keys or network; fixtures/live/ need them.
const fixtures = readdirSync(new URL("../fixtures/", import.meta.url)).filter((f) => f.endsWith(".json"));
const load = (f: string): ComponentRequest => JSON.parse(readFileSync(new URL(`../fixtures/${f}`, import.meta.url), "utf8"));
const request = load(fixtures[0]);

test("the descriptor meets the contract", () => {
  assert.deepEqual(checkDescriptor(descriptor).errors, []);
  assert.equal(descriptor.contractsVersion, contractsVersion);
  assert.equal(descriptor.inputs.schema, "schemas/inputs.schema.json");
  assert.match(descriptor.repository ?? "", /^https:\/\/github\.com\/CampaignLab\/[a-z0-9-]+$/, "component.json names its repository (decision 21)");
});

test("the descriptor lists exactly the implementations the code has", () => {
  assert.deepEqual(descriptor.implementations.map((i) => i.name).sort(), Object.keys(component.implementations).sort());
});

test("there is at least one fixture request", () => assert.ok(fixtures.length > 0));

for (const f of fixtures) {
  test(`answers fixtures/${f} with a valid ok response`, async () => {
    const req = load(f);
    const answer = await handle(req);
    assert.equal(answer.httpStatus, 200);
    const res = answer.body as ComponentResponse;
    assert.equal(res.status, "ok", res.error?.message);
    assert.equal(res.requestId, req.requestId);
    assert.equal(res.runId, req.runId);
    assert.ok(res.descriptions.length > 0 || descriptor.describes.length === 0, "it wrote nothing");
    for (const d of res.descriptions) assert.ok(descriptor.describes.includes(d.mediaType), `${d.mediaType} is not in describes`);
    assert.ok(res.events.length > 0, "it emitted no events for the second screen");
    res.events.forEach((e, i) => {
      assert.equal(e.seq, i + 1, "events number from 1 with no gaps");
      assert.ok(descriptor.emits.includes(e.kind), `${e.kind} is not in emits`);
      if (e.parentSeq !== undefined) assert.ok(e.parentSeq < e.seq, "parentSeq points back");
    });
  });
}

test("rejects what is not a component request", async () => {
  assert.equal((await handle({ hello: "world" })).httpStatus, 400);
  assert.equal((await handle({ ...request, component: { name: "someone-else", implementation: "x" } })).httpStatus, 400);
});

test("fails with bad-inputs when the inputs break its input schema", async () => {
  const res = (await handle({ ...request, inputs: { unexpected: true } })).body as ComponentResponse;
  assert.equal(res.status, "failed");
  assert.equal(res.error?.code, "bad-inputs");
});

test("fails with unsupported-implementation for one it does not have", async () => {
  const res = (await handle({ ...request, component: { ...request.component, implementation: "no-such-thing" } })).body as ComponentResponse;
  assert.equal(res.error?.code, "unsupported-implementation");
});

test("fails with unsupported-version for a newer contracts version", async () => {
  const [major, minor] = contractsVersion.split(".").map(Number);
  const res = (await handle({ ...request, contractsVersion: `${major}.${minor + 1}.0` })).body as ComponentResponse;
  assert.equal(res.error?.code, "unsupported-version");
});

// The hub's health body (contracts 0.7.0), from the descriptor and the pinned contracts,
// less the versions below the component's takesFrom.
const { takesFrom } = component;
const expectedHealth = {
  status: "ok",
  name: descriptor.name,
  version: descriptor.version,
  contractsVersions: takesFrom ? contractsVersions.filter((v) => !versionBelow(v, takesFrom)) : contractsVersions,
  implementations: descriptor.implementations.map((i) => i.name),
  ok: true,
};

test("serves the request, the descriptor and a health check over HTTP", async () => {
  const server = serve(component, 0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  try {
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), expectedHealth);
    assert.equal(((await (await fetch(`${base}/component.json`)).json()) as { name: string }).name, descriptor.name);
    const res = await fetch(base, { method: "POST", body: JSON.stringify(request), headers: { "content-type": "application/json" } });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as ComponentResponse).status, "ok");
    assert.equal((await fetch(base, { method: "POST", body: "not json" })).status, 400);
  } finally {
    server.close();
  }
});

test("its listener serves the same routes under a base path, for a host of many components", async () => {
  const server = createServer(listener(component, { basePath: `/${descriptor.name}` }));
  server.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://localhost:${(server.address() as AddressInfo).port}/${descriptor.name}`;
  try {
    assert.deepEqual(await (await fetch(`${base}/health`)).json(), expectedHealth);
    assert.equal(((await (await fetch(`${base}/component.json`)).json()) as { repository: string }).repository, descriptor.repository);
    const res = await fetch(`${base}/`, { method: "POST", body: JSON.stringify(request), headers: { "content-type": "application/json" } });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as ComponentResponse).status, "ok");
    assert.equal((await fetch(`${base}/`, { method: "POST", body: "not json" })).status, 400);
    assert.equal((await fetch(`${base}/`, { method: "POST", body: "x".repeat(5 * 1024 * 1024 + 1) })).status, 413);
    assert.equal((await fetch(`${base}x/health`)).status, 404);
    assert.equal((await fetch(base.replace(`/${descriptor.name}`, "/health"))).status, 404);
  } finally {
    server.close();
  }
});
