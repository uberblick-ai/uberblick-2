#!/usr/bin/env node
/** Exercise the real edge configuration without Docker: node scripts/hub-origin-security-proof.mjs <caddy> <web-bundle>. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertHubOriginSecurity, assertOriginResponse } from "./lib/hub-origin-security.mjs";

assert.equal(process.argv.length, 4, "Usage: node scripts/hub-origin-security-proof.mjs <caddy> <web-bundle>");
const binary = resolve(process.argv[2]);
const bundle = resolve(process.argv[3]);
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const scratch = await mkdtemp(join(process.env.UB_AGENTS_SCRATCH ?? tmpdir(),
  `hub-origin-proof-${process.env.UB_AGENTS_RUN ?? "local"}-`));
const sockets = new Set();
const upstream = createServer((incoming, response) => {
  const path = incoming.url ?? "";
  const type = path.includes("sse-probe") ? "text/event-stream"
    : path.includes("json-probe") ? "application/problem+json"
    : path.includes("markdown-probe") ? "text/markdown"
    : path.startsWith("/ws") ? "text/plain"
    : path.startsWith("/oauth/authorize") ? "text/html; charset=utf-8" : "application/json";
  response.writeHead(path.includes("refusal") ? 403 : 200, {
    "Content-Security-Policy": ["default-src 'none'", "script-src 'unsafe-inline'"],
    "X-Content-Type-Options": ["upstream-one", "upstream-two"], "Content-Type": type,
  });
  response.end(type === "text/event-stream" ? "event: message\ndata: {\"jsonrpc\":\"2.0\"}\n\n"
    : type.startsWith("text/html") ? "<p>Authorization request refused</p>"
    : type === "text/markdown" ? "# Markdown stays data\n"
    : type === "text/plain" ? "Welcome to Hocuspocus!" : '{"ok":true}');
});
upstream.on("connection", socket => { sockets.add(socket); socket.once("close", () => sockets.delete(socket)); });
upstream.on("upgrade", (incoming, socket) => {
  const accept = createHash("sha1").update(`${incoming.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: ${accept}\r\nContent-Security-Policy: default-src 'none'\r\nContent-Security-Policy: script-src 'unsafe-inline'\r\nX-Content-Type-Options: upstream\r\n\r\n`);
});

let caddy;
let childClosed;
let childError;
let caddyLog = "";
let requests = 0;
let port;
let stopped;
function stop(reason) {
  stopped = reason;
  caddy?.kill("SIGKILL");
  for (const socket of sockets) socket.destroy();
  upstream.close();
}
const deadline = setTimeout(() => stop("Proof exceeded its 30-second deadline"), 30_000);
const interrupt = () => stop("Proof interrupted");
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

function send(path, method = "GET", extraHeaders = {}) {
  requests += 1;
  return new Promise((resolveResponse, reject) => {
    const outgoing = request({ host: "127.0.0.1", port, path, method,
      headers: { Connection: "close", ...extraHeaders } }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => resolveResponse({ status: response.statusCode, headers: response.headers,
        rawHeaders: response.rawHeaders, body: Buffer.concat(chunks).toString("utf8") }));
    });
    outgoing.on("error", reject);
    outgoing.on("upgrade", (response, socket) => {
      socket.destroy();
      resolveResponse({ status: response.statusCode, headers: response.headers, rawHeaders: response.rawHeaders, body: "" });
    });
    outgoing.setTimeout(3000, () => outgoing.destroy(new Error(`Timed out: ${method} ${path}`)));
    outgoing.end();
  });
}

try {
  const snippet = join(bundle, "uberblick-csp.caddy");
  const generated = await readFile(snippet, "utf8");
  const policy = JSON.parse(generated.match(/^Content-Security-Policy (".+")$/m)?.[1] ?? "null");
  assert.equal(typeof policy, "string", "the built bundle supplies its generated policy");
  const html = await readFile(join(bundle, "index.html"), "utf8");
  const upstreamPort = await listen(upstream);
  const reservation = createServer();
  port = await listen(reservation);
  await new Promise((resolveClose, reject) => reservation.close(error => error ? reject(error) : resolveClose()));
  const source = await readFile(join(root, "Caddyfile"), "utf8");
  const config = source.replace("admin 127.0.0.1:2019", `admin off\n\tpersist_config off\n\tstorage file_system {\n\t\troot ${JSON.stringify(join(scratch, "caddy-data"))}\n\t}`)
    .replace("{$WEB_SITE}", `http://127.0.0.1:${port}`)
    .replaceAll("/etc/caddy/uberblick-csp.caddy", JSON.stringify(snippet))
    .replaceAll("hub:1234", `127.0.0.1:${upstreamPort}`).replaceAll("mcp:3001", `127.0.0.1:${upstreamPort}`)
    .replace("root * /srv", `root * ${JSON.stringify(bundle)}`)
    .replaceAll("{$HUB_URL}", "ws://127.0.0.1/ws").replaceAll("{$WORKSPACES}", "proof-workspace");
  const configPath = join(scratch, "Caddyfile");
  await writeFile(configPath, config);
  caddy = spawn(binary, ["run", "--config", configPath, "--adapter", "caddyfile"], { stdio: ["ignore", "pipe", "pipe"], timeout: 30_000, killSignal: "SIGKILL" });
  childClosed = new Promise(resolveChild => {
    caddy.once("exit", resolveChild);
    caddy.once("error", error => { childError = error; resolveChild(); });
  });
  for (const output of [caddy.stdout, caddy.stderr]) output.on("data", data => { caddyLog = `${caddyLog}${data}`.slice(-32_000); });
  const readyDeadline = Date.now() + 5000;
  for (;;) {
    try { await send("/"); break; }
    catch (error) {
      if (stopped || childError || caddy.exitCode !== null || Date.now() > readyDeadline) throw childError ?? error;
      await new Promise(resolveWait => setTimeout(resolveWait, 25));
    }
  }
  await assertHubOriginSecurity(send, policy, html);
  for (const path of ["/ws/refusal", "/auth/refusal", "/oauth/authorize/refusal"]) {
    assertOriginResponse(await send(path), policy, `GET ${path}`);
  }
  for (const [path, type] of [["/mcp/sse-probe", "text/event-stream; charset=utf-8"],
    ["/mcp/json-probe", "application/problem+json; charset=utf-8"], ["/ws/markdown-probe", "text/markdown; charset=utf-8"]]) {
    const response = await send(path);
    assertOriginResponse(response, policy, "Upstream data response");
    assert.equal(response.headers["content-type"], type, path);
  }
  const upgrade = await send("/ws", "GET", { Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==" });
  assert.equal(upgrade.status, 101);
  assertOriginResponse(upgrade, policy, "WebSocket upgrade");
  for (const socket of sockets) socket.destroy();
  await new Promise((resolveClose, reject) => upstream.close(error => error ? reject(error) : resolveClose()));
  const unavailable = await send("/auth/unavailable");
  assert.equal(unavailable.status, 502);
  assertOriginResponse(unavailable, policy, "Caddy upstream unavailable");
  assert.equal(unavailable.headers["content-type"], "text/plain; charset=utf-8");
  assert.equal(stopped, undefined);
  console.log(`PASS: ${requests} live Caddy requests; route sweep, static/runtime data, duplicate header overwrite, UTF-8 data/streams, WebSocket upgrade and generated 502.`);
} catch (error) {
  console.error(error);
  if (caddyLog) console.error(caddyLog);
  process.exitCode = 1;
} finally {
  clearTimeout(deadline);
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
  for (const socket of sockets) socket.destroy();
  upstream.closeAllConnections();
  if (upstream.listening) await new Promise(resolveClose => upstream.close(resolveClose));
  if (caddy) {
    const kill = setTimeout(() => caddy.kill("SIGKILL"), 2000);
    if (caddy.exitCode === null) caddy.kill("SIGTERM");
    await childClosed;
    clearTimeout(kill);
  }
  await rm(scratch, { recursive: true, force: true });
}
