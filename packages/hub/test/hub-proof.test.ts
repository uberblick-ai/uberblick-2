import { randomBytes } from "node:crypto";
import { request, type IncomingHttpHeaders } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createHub, type Hub } from "../src/index.js";
import {
  canonicalAddress,
  createHubChallenge,
  HUB_CHALLENGE_HEADER,
  HUB_PROOF_HEADER,
  isHubChallenge,
  signHubProof,
  verifyHubProof,
} from "../src/hub-proof.js";
import { startHub, TEST_SECRET, tempDatabasePath } from "./helpers.js";

const target = { challenge: createHubChallenge(), address: "127.0.0.1", port: 1234 };

describe("hub proof", () => {
  it("verifies only with the same secret, challenge, address and port", () => {
    const proof = signHubProof(TEST_SECRET, target);
    expect(verifyHubProof(TEST_SECRET, target, proof)).toBe(true);
    expect(verifyHubProof(`${TEST_SECRET}x`, target, proof)).toBe(false);
    expect(verifyHubProof(TEST_SECRET, { ...target, challenge: createHubChallenge() }, proof)).toBe(false);
    // A listener on another address or port cannot relay the genuine hub's answer.
    expect(verifyHubProof(TEST_SECRET, { ...target, address: "::1" }, proof)).toBe(false);
    expect(verifyHubProof(TEST_SECRET, { ...target, address: "127.0.0.2" }, proof)).toBe(false);
    expect(verifyHubProof(TEST_SECRET, { ...target, port: 1235 }, proof)).toBe(false);
  });

  it("treats an IPv4-mapped address as the IPv4 address", () => {
    const proof = signHubProof(TEST_SECRET, { ...target, address: "::ffff:127.0.0.1" });
    expect(verifyHubProof(TEST_SECRET, target, proof)).toBe(true);
    expect(canonicalAddress("[::1]")).toBe("::1");
    expect(canonicalAddress("localhost")).toBeNull();
  });

  it("refuses malformed challenges, proofs and targets instead of signing or accepting them", () => {
    expect(isHubChallenge(target.challenge)).toBe(true);
    expect(isHubChallenge(`${target.challenge}A`)).toBe(false);
    expect(isHubChallenge("short")).toBe(false);
    // The last character of a 32-byte encoding carries two unused bits.
    expect(isHubChallenge(`${target.challenge.slice(0, 42)}B`)).toBe(false);
    expect(signHubProof(TEST_SECRET, { ...target, challenge: "not a challenge" })).toBeNull();
    expect(signHubProof(TEST_SECRET, { ...target, address: "" })).toBeNull();
    expect(signHubProof(TEST_SECRET, { ...target, port: 0 })).toBeNull();
    expect(signHubProof("", target)).toBeNull();
    for (const proof of [undefined, "", ["a"], randomBytes(32).toString("base64url"), randomBytes(31).toString("base64url")]) {
      expect(verifyHubProof(TEST_SECRET, target, proof)).toBe(false);
    }
  });
});

const hubs: Hub[] = [];
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.stop();
});

/** A bare upgrade request, so the response headers are visible. */
function upgrade(port: number, headers: Record<string, string>): Promise<{ status: number; headers: IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const outgoing = request({
      host: "127.0.0.1", port, path: "/",
      headers: {
        Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"), ...headers,
      },
    });
    outgoing.once("upgrade", (response, socket) => {
      socket.destroy();
      resolve({ status: response.statusCode ?? 0, headers: response.headers });
    });
    outgoing.once("response", (response) => {
      response.resume();
      resolve({ status: response.statusCode ?? 0, headers: response.headers });
    });
    outgoing.once("error", reject);
    outgoing.end();
  });
}

describe("loopback hub upgrade", () => {
  it("answers a challenge with a proof bound to the address the client reached", async () => {
    const hub = await startHub({ address: "127.0.0.1" });
    hubs.push(hub);
    const challenge = createHubChallenge();
    const answer = await upgrade(hub.port, { [HUB_CHALLENGE_HEADER]: challenge });
    expect(answer.status).toBe(101);
    expect(verifyHubProof(TEST_SECRET, { challenge, address: "127.0.0.1", port: hub.port }, answer.headers[HUB_PROOF_HEADER])).toBe(true);
  });

  it("never echoes a client-supplied proof and sends none without a valid challenge", async () => {
    const hub = await startHub({ address: "127.0.0.1" });
    hubs.push(hub);
    const forged = randomBytes(32).toString("base64url");
    for (const headers of [{ [HUB_PROOF_HEADER]: forged }, { [HUB_CHALLENGE_HEADER]: "x", [HUB_PROOF_HEADER]: forged }]) {
      const answer = await upgrade(hub.port, headers);
      expect(answer.status).toBe(101);
      expect(answer.headers[HUB_PROOF_HEADER]).toBeUndefined();
    }
  });

  it("sends no proof from a hub admitting devices, which holds no shared secret", async () => {
    const hub = await createHub({
      address: "127.0.0.1", port: 0, databasePath: tempDatabasePath(), log() {},
    }, { deviceCredentials: true });
    hubs.push(hub);
    const answer = await upgrade(hub.port, { [HUB_CHALLENGE_HEADER]: createHubChallenge() });
    expect(answer.headers[HUB_PROOF_HEADER]).toBeUndefined();
  });
});
