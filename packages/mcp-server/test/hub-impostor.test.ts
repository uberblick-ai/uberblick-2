/** A loopback listener without the local secret receives nothing from the client. */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { HUB_CHALLENGE_HEADER, HUB_PROOF_HEADER, signHubProof } from "@uberblick/hub/hub-proof";
import { afterEach, expect, it } from "vitest";
import * as Y from "yjs";
import { Awareness } from "y-protocols/awareness";
import { formatHubFailure } from "../src/hub-failure.js";
import { HUB_UNVERIFIED, HubSync } from "../src/sync.js";
import { cleanupTestResources, hubUrl, testConfig, TEST_SECRET, trackListener, waitUntil, WORKSPACE } from "./helpers.js";

const clients: HubSync[] = [];
const listeners: ReturnType<typeof trackListener>[] = [];
afterEach(async () => {
  await cleanupTestResources({
    clients: clients.splice(0).map((sync) => () => sync.destroy()),
    hubs: listeners.splice(0).map((listener) => () => listener.close()),
  });
});

/**
 * Completes every upgrade, with whatever proof `answer` returns, and records
 * each byte the client sends after it: an impostor that accepts any token.
 */
async function impostor(answer: (request: IncomingMessage, port: number) => string | null) {
  const server = createServer();
  const listener = trackListener(server);
  listeners.push(listener);
  const fixture = { port: 0, upgrades: 0, received: 0 };
  server.on("upgrade", (request: IncomingMessage, socket: Duplex) => {
    fixture.upgrades += 1;
    const accept = createHash("sha1")
      .update(`${request.headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest("base64");
    const proof = answer(request, fixture.port);
    socket.on("data", (chunk: Buffer) => { fixture.received += chunk.length; });
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Accept: ${accept}\r\n${proof === null ? "" : `${HUB_PROOF_HEADER}: ${proof}\r\n`}\r\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  fixture.port = (server.address() as { port: number }).port;
  return fixture;
}

function challenge(request: IncomingMessage): string {
  return String(request.headers[HUB_CHALLENGE_HEADER] ?? "");
}

function attachRoom(sync: HubSync): void {
  const doc = new Y.Doc();
  doc.getText("body").insert(0, "confidential");
  sync.attach({ room: `${WORKSPACE}/_directory`, doc, awareness: new Awareness(doc) });
}

it.each([
  ["no proof", () => null],
  ["a proof under another secret", (request: IncomingMessage, port: number) =>
    signHubProof("another-secret", { challenge: challenge(request), address: "127.0.0.1", port })],
  // A genuine hub's answer relayed from another address or port of this machine.
  ["a relayed proof for another port", (request: IncomingMessage, port: number) =>
    signHubProof(TEST_SECRET, { challenge: challenge(request), address: "127.0.0.1", port: port + 1 })],
  ["a relayed proof for another address", (request: IncomingMessage, port: number) =>
    signHubProof(TEST_SECRET, { challenge: challenge(request), address: "::1", port })],
  ["a replayed proof for an earlier challenge", (_request: IncomingMessage, port: number) =>
    signHubProof(TEST_SECRET, { challenge: "A".repeat(43), address: "127.0.0.1", port })],
] as const)("sends nothing to a listener answering with %s", async (_label, answer) => {
  const peer = await impostor(answer);
  const sync = new HubSync(testConfig({ hubUrl: hubUrl(peer.port), authSecret: TEST_SECRET }), () => {});
  clients.push(sync);
  attachRoom(sync);
  await waitUntil("the client to refuse the listener", () => sync.state().status === "auth-failed" && peer.upgrades >= 2);
  const state = sync.state();
  expect(state.reason).toBe(HUB_UNVERIFIED);
  expect(formatHubFailure(state)).toBe(
    `the program at 127.0.0.1:${peer.port} did not prove it holds this computer's local hub secret: ` +
      "it may be another account's program, or an older `ub open` that needs a restart",
  );
  // Not a token, an awareness frame or a document byte across every redial.
  expect(peer.received).toBe(0);
});

it("syncs with a listener that proves the secret for the address the client reached", async () => {
  const peer = await impostor((request, port) =>
    signHubProof(TEST_SECRET, { challenge: challenge(request), address: "127.0.0.1", port }));
  const sync = new HubSync(testConfig({ hubUrl: hubUrl(peer.port), authSecret: TEST_SECRET }), () => {});
  clients.push(sync);
  attachRoom(sync);
  // The proof only opens the socket; the token follows it.
  await waitUntil("the client to send its token after the proof", () => peer.received > 0);
  expect(sync.state().status).not.toBe("auth-failed");
});
