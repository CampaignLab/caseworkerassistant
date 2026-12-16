// The web service around a component (decision 8):
//   POST /               a component request in, a component response out
//   GET  /component.json the descriptor
//   GET  /health         the hub's health body (contracts 0.7.0): status, name, version, the contracts
//                        versions it takes and its implementations; and ok, for hosts that read it
// listener() is these routes as a request listener, so a host serving many components in one
// process (the run builder's template host) can mount each under its own base path with the
// kit's own routes; serve() is the same listener on a port of its own.

import { createServer, type RequestListener, type Server } from "node:http";
import { logError, makeHandler, messageOf, versionBelow, type Component, type Log } from "./component.ts";
import { contractsVersions } from "./contract.ts";

export const MAX_BODY = 5 * 1024 * 1024;

export interface ListenerOptions {
  /** Where the routes start ("/newsroom-video"): POST <basePath>/, GET <basePath>/component.json and <basePath>/health. Default "", the root. */
  basePath?: string;
  /** Where failures are logged; the kit's logError by default. */
  log?: Log;
}

export function listener(component: Component, options: ListenerOptions = {}): RequestListener {
  const log = options.log ?? logError;
  const handle = makeHandler(component, undefined, log);
  const d = component.descriptor;
  const health = {
    status: "ok",
    name: d.name,
    ...(d.version ? { version: d.version } : {}),
    contractsVersions: component.takesFrom ? contractsVersions.filter((v) => !versionBelow(v, component.takesFrom!)) : contractsVersions,
    implementations: d.implementations.map((i) => i.name),
    ok: true,
  };
  const base = (options.basePath ?? "").replace(/\/+$/, "");
  return async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body, null, 2) + "\n");
    };
    const path = (req.url ?? "/").split("?")[0];
    try {
      const route = path === base ? "/" : path.startsWith(base + "/") ? path.slice(base.length) : undefined;
      if (req.method === "GET" && route === "/health") return send(200, health);
      if (req.method === "GET" && route === "/component.json") return send(200, component.descriptor);
      if (req.method !== "POST" || route !== "/") {
        return send(404, {
          error: `${d.name} has no route ${req.method} ${path}. POST a component request to ${base}/, or GET ${base}/component.json or ${base}/health. (component-kit/route-not-found)`,
        });
      }
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY) {
          log(`${d.name}: refused a request over ${MAX_BODY / 1024 / 1024} MB (component-kit/request-too-large)`);
          return send(413, {
            error: `The request is over ${d.name}'s limit of ${MAX_BODY / 1024 / 1024} MB. Send less context or fewer files. (component-kit/request-too-large)`,
          });
        }
        chunks.push(chunk as Buffer);
      }
      let body: unknown;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch (error) {
        return send(400, {
          error: `The request body isn't JSON (${messageOf(error)}), so ${d.name} can't read it. Send the component request as JSON. (component-kit/request-not-json)`,
          details: [],
        });
      }
      const answer = await handle(body);
      send(answer.httpStatus, answer.body);
    } catch (error) {
      log(`${d.name}: crashed answering ${req.method} ${path} (component-kit/server-crashed)`, error);
      const body = {
        error: `${d.name} crashed answering ${req.method} ${path}: ${messageOf(error)}. This is a bug in the component; the stack is in its log. (component-kit/server-crashed)`,
      };
      if (!res.headersSent) send(500, body);
      else res.end();
    }
  };
}

export function serve(component: Component, port: number): Server {
  const server = createServer(listener(component));
  server.on("error", (error: NodeJS.ErrnoException) => {
    const d = component.descriptor;
    const why =
      error.code === "EADDRINUSE"
        ? `port ${port} is already in use. Close the other copy, or set PORT to a free port. (component-kit/port-busy)`
        : error.code === "EACCES"
          ? `it isn't allowed to listen on port ${port}. Set PORT to a port above 1024. (component-kit/port-not-allowed)`
          : `${messageOf(error)}. (component-kit/server-failed)`;
    logError(`Couldn't start ${d.title ?? d.name} (${d.name}): ${why}`, error);
    process.exitCode = 1;
    server.close();
  });
  server.listen(port);
  return server;
}
