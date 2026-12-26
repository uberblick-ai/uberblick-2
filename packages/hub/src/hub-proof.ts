/**
 * A loopback hub proves it holds the local signing secret before a client
 * sends anything on the socket. The client sends a fresh challenge with the
 * WebSocket upgrade; the hub answers on the upgrade response with an HMAC over
 * the challenge and the address the connection reached, and the client checks
 * it before the socket opens. The address binding keeps an answer valid only
 * on the address and port it was given for.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";

export const HUB_CHALLENGE_HEADER = "x-uberblick-hub-challenge";
export const HUB_PROOF_HEADER = "x-uberblick-hub-proof";
/** A hub admitting signed-in devices says so instead: it holds no shared secret. */
export const HUB_ADMISSION_HEADER = "x-uberblick-hub-admission";

const CHALLENGE_BYTES = 32;
const PROOF_BYTES = 32;
/** Unpadded base64url of exactly CHALLENGE_BYTES (and PROOF_BYTES) bytes. */
const ENCODED_32_BYTES = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
/**
 * The input carries `/` and newlines, which a base64url token payload never
 * does, so a proof can never stand in for a token signature.
 */
const DOMAIN = "uberblick-hub-proof/1";

export interface HubProofTarget {
  /** The client's challenge, as sent. */
  challenge: string;
  /** The IP address the TCP connection reached. */
  address: string;
  port: number;
}

export function createHubChallenge(): string {
  return randomBytes(CHALLENGE_BYTES).toString("base64url");
}

export function isHubChallenge(value: unknown): value is string {
  return typeof value === "string" && ENCODED_32_BYTES.test(value);
}

/** One spelling per address: IPv4-mapped IPv6 is the IPv4 address. */
export function canonicalAddress(address: string): string | null {
  const unbracketed = address.replace(/^\[|\]$/g, "").toLowerCase();
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(unbracketed);
  const candidate = mapped?.[1] ?? unbracketed;
  return isIP(candidate) === 0 ? null : candidate;
}

function proofInput({ challenge, address, port }: HubProofTarget): string | null {
  const canonical = canonicalAddress(address);
  if (!isHubChallenge(challenge) || canonical === null ||
      !Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return `${DOMAIN}\n${challenge}\n${canonical}\n${port}`;
}

function mac(secret: string, input: string): Buffer {
  // The same UTF-8 secret bytes the root token key uses.
  return createHmac("sha256", Buffer.from(secret, "utf8")).update(input, "utf8").digest();
}

/** Null for a malformed challenge or address: the hub then sends no proof. */
export function signHubProof(secret: string, target: HubProofTarget): string | null {
  const input = proofInput(target);
  return input === null || secret === "" ? null : mac(secret, input).toString("base64url");
}

/** Synchronous so the client can decide inside the upgrade callback. */
export function verifyHubProof(secret: string, target: HubProofTarget, proof: unknown): boolean {
  const input = proofInput(target);
  if (input === null || secret === "" || typeof proof !== "string" || !ENCODED_32_BYTES.test(proof)) {
    return false;
  }
  const offered = Buffer.from(proof, "base64url");
  return offered.length === PROOF_BYTES && timingSafeEqual(offered, mac(secret, input));
}

/**
 * The upgrade hooks of a hub: `stamp` runs in onUpgrade, where the socket is
 * known, and `headers` reads back only what it stamped. Without a secret the
 * hub admits devices and says so.
 */
export function hubUpgradeAnswer(secret: string | undefined): {
  stamp(request: IncomingMessage): void;
  headers(request: Request): Record<string, string> | undefined;
} {
  return {
    stamp(request) {
      delete request.headers[HUB_PROOF_HEADER];
      delete request.headers[HUB_ADMISSION_HEADER];
      const challenge = request.headers[HUB_CHALLENGE_HEADER];
      if (!isHubChallenge(challenge)) return;
      if (secret === undefined) {
        request.headers[HUB_ADMISSION_HEADER] = "device";
        return;
      }
      const proof = signHubProof(secret, {
        challenge, address: request.socket?.localAddress ?? "", port: request.socket?.localPort ?? 0,
      });
      if (proof !== null) request.headers[HUB_PROOF_HEADER] = proof;
    },
    headers(request) {
      const answer: Record<string, string> = {};
      for (const name of [HUB_PROOF_HEADER, HUB_ADMISSION_HEADER]) {
        const value = request.headers.get(name);
        if (value !== null) answer[name] = value;
      }
      return Object.keys(answer).length === 0 ? undefined : answer;
    },
  };
}
