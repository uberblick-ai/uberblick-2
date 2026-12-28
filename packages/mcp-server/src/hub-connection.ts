/** Observe this client's socket without rendering text supplied by a peer. */
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import { isIP, type Socket } from "node:net";
import { createHubChallenge, HUB_ADMISSION_HEADER, HUB_CHALLENGE_HEADER, HUB_PROOF_HEADER, verifyHubProof } from "@uberblick/hub/hub-proof";
import { CERTIFICATE_CODES, type HubFailureCause } from "./hub-failure.js";

interface Failure {
  cause: HubFailureCause;
  detail: string;
}

interface Attempt {
  host: string;
  port: number;
  endpoint: string;
  pending: boolean;
  opened: boolean;
  startedAt: number;
  failure: Failure | undefined;
  socket?: Socket;
  closed: boolean;
}

const transports = new WeakMap<WebSocket, Attempt>();
const owners = new WeakMap<WebSocket, HubConnection>();

/** Observe close before Hocuspocus removes its listeners and forgets the socket. */
export function closeHubSocket(socket: WebSocket | null | undefined, destroy: () => void): Promise<void> {
  const owner = socket === null || socket === undefined ? undefined : owners.get(socket);
  return owner?.close(destroy) ?? closeSockets(socket === null || socket === undefined ? [] : [socket], destroy);
}

async function closeSockets(sockets: WebSocket[], destroy: () => void): Promise<void> {
  const closed = sockets.flatMap((socket) => {
    const transport = transports.get(socket)?.socket;
    return [
      // An aborted Node dial can remain CLOSING after dispatching close.
      socket.readyState === socket.CLOSED || transports.get(socket)?.closed === true
        ? Promise.resolve()
        : new Promise<void>((resolve) => socket.addEventListener("close", () => resolve(), { once: true })),
      transport === undefined || transport.closed
        ? Promise.resolve()
        : new Promise<void>((resolve) => transport.once("close", () => resolve())),
    ];
  });
  try {
    destroy();
  } finally {
    // A peer may never answer the close frame, or may stop reading entirely.
    // Pending writes receive their acknowledgement opportunity before destruction;
    // releasing the transport must not add another wait to that deadline.
    for (const socket of sockets) {
      socket.close();
      transports.get(socket)?.socket?.destroy();
    }
    await Promise.all(closed);
  }
}

// The dispatcher handler is Node's own WebSocket handler. Forward all its
// hooks; only observe the error and the status, without replacing its behavior.
interface Handler {
  onResponseError?: (controller: unknown, error: unknown) => void;
  onResponseStart?: (controller: unknown, status: number, ...rest: unknown[]) => void;
  onRequestUpgrade?: (controller: unknown, status: number, headers: unknown, socket: Socket) => void;
}
interface Controller {
  abort(reason: Error): void;
}
interface Dispatcher {
  dispatch(options: unknown, handler: Handler): boolean;
}

const dispatchAttempt = new AsyncLocalStorage<{ attempt: Attempt; active: boolean }>();
const requests = new WeakMap<object, Attempt>();
subscribe("undici:request:create", (message) => {
  const context = dispatchAttempt.getStore();
  const { request } = message as { request: object };
  if (context?.active) requests.set(request, context.attempt);
});
subscribe("undici:client:sendHeaders", (message) => {
  const { request, socket } = message as {
    request: object;
    socket: Socket;
  };
  const attempt = requests.get(request);
  if (attempt) attempt.socket = socket;
  if (attempt && socket.remoteAddress && isIP(socket.remoteAddress) && socket.remotePort === attempt.port) {
    attempt.endpoint = endpoint(socket.remoteAddress, attempt.port);
  }
});

function endpoint(address: string, port: number): string {
  return `${isIP(address) === 6 ? `[${address}]` : address}:${port}`;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

function errorFailure(error: unknown, attempt: Attempt, timeoutMs: number): Failure | undefined {
  const fields = record(error);
  // Node's multiple-address connector puts the actual refused endpoints in
  // errors[], not on the AggregateError. Report a classified dial from it.
  if (Array.isArray(fields.errors)) {
    for (const nested of fields.errors) {
      const failure = errorFailure(nested, attempt, timeoutMs);
      if (failure) return failure;
    }
  }
  const code = fields.code;
  if (typeof code !== "string" || !/^[A-Z][A-Z0-9_]*$/.test(code)) return undefined;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN" || fields.syscall === "getaddrinfo") {
    return { cause: "dns", detail: `${code} ${attempt.host}` };
  }
  const address = typeof fields.address === "string" && isIP(fields.address) ? fields.address : undefined;
  const target = address ? endpoint(address, attempt.port) : attempt.endpoint;
  if (code === "ECONNREFUSED" && address) {
    return { cause: "refused", detail: `${code} ${target}` };
  }
  if (code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT" || code === "UND_ERR_HEADERS_TIMEOUT") {
    return { cause: "timeout", detail: `${timeoutMs / 1000} ${target} ${code}` };
  }
  if (code.startsWith("ERR_TLS_") || code.startsWith("ERR_SSL_") || CERTIFICATE_CODES.has(code)) {
    return { cause: "tls", detail: `${code} ${attempt.host}` };
  }
  return undefined;
}

export class HubConnection {
  private current: Attempt | undefined;
  private latest: Failure | undefined;
  private readonly sockets = new Set<WebSocket>();

  constructor(private readonly timeoutMs: number) {}

  /** Include sockets forgotten by provider retries while their close is pending. */
  close(destroy: () => void): Promise<void> {
    return closeSockets([...this.sockets], destroy);
  }

  /**
   * A fresh observer for each native WebSocket, including provider retries.
   * While `proofSecret` returns a secret, a socket opens only after the hub
   * proved it holds that secret; otherwise it fails before sending anything.
   * A hub that says it admits devices instead calls `onDeviceAdmission`.
   */
  websocket(proofSecret: () => string | null = () => null, onDeviceAdmission: () => void = () => {}) {
    const observer = this;
    // Access initializes Node's lazy undici global dispatcher. No global
    // dispatcher is replaced; fetches and other replicas keep their own paths.
    const NativeWebSocket = WebSocket;
    const globals = globalThis as unknown as Record<symbol, Dispatcher>;
    const nativeDispatcher = globals[Symbol.for("undici.globalDispatcher.2")] ?? globals[Symbol.for("undici.globalDispatcher.1")];
    if (nativeDispatcher === undefined) return NativeWebSocket;
    const dispatcher: Dispatcher = nativeDispatcher;
    const NodeWebSocket = NativeWebSocket as unknown as {
      new(url: string, init: { dispatcher: Dispatcher; headers?: Record<string, string> }): WebSocket;
    };
    return class extends NodeWebSocket {
      constructor(url: string) {
        const target = new URL(url);
        const host = target.hostname;
        const port = Number(target.port || (target.protocol === "wss:" ? 443 : 80));
        const attempt: Attempt = { host, port, endpoint: `${host}:${port}`, pending: true, opened: false, startedAt: Date.now(), failure: undefined, closed: false };
        observer.current = attempt;
        const secret = proofSecret();
        const challenge = secret === null ? null : createHubChallenge();
        super(url, { ...(challenge === null ? {} : { headers: { [HUB_CHALLENGE_HEADER]: challenge } }), dispatcher: {
          dispatch(options, handler) {
            const observed: Handler = {
              ...handler,
              onResponseError(controller, error) {
                // A refused HTTP upgrade is aborted by the native handler;
                // that secondary error must not erase the observed status.
                if (attempt.failure?.cause !== "http" && attempt.failure?.cause !== "unverified") {
                  attempt.failure = errorFailure(error, attempt, observer.timeoutMs);
                }
                attempt.pending = false;
                if (observer.current === attempt) observer.latest = attempt.failure;
                handler.onResponseError?.call(this, controller, error);
              },
              onResponseStart(controller, status, ...rest) {
                if (Number.isInteger(status) && status >= 200 && status <= 599 && status !== 101) {
                  attempt.failure = { cause: "http", detail: `${status} ${host}` };
                }
                handler.onResponseStart?.call(this, controller, status, ...rest);
              },
              onRequestUpgrade(controller, status, headers, socket) {
                if (secret !== null && challenge !== null) {
                  const address = socket.remoteAddress ?? "";
                  const port = socket.remotePort ?? 0;
                  const answer = record(headers);
                  if (!verifyHubProof(secret, { challenge, address, port }, answer[HUB_PROOF_HEADER])) {
                    // Anything may claim device admission; it only selects stronger admission.
                    if (answer[HUB_ADMISSION_HEADER] === "device") {
                      onDeviceAdmission();
                    } else {
                      attempt.failure = { cause: "unverified", detail: isIP(address) ? endpoint(address, port) : attempt.endpoint };
                      if (observer.current === attempt) observer.latest = attempt.failure;
                    }
                    // Fail before the native handler sees the upgrade, so it never opens.
                    (controller as Controller).abort(new Error("the hub did not prove it holds the local secret"));
                    socket.destroy();
                    return;
                  }
                }
                handler.onRequestUpgrade?.call(this, controller, status, headers, socket);
              },
            };
            const context = { attempt, active: true };
            return dispatchAttempt.run(context, () => {
              // Request construction is synchronous in dispatch. Async work
              // inherits ALS, but must not attribute a later fetch to us.
              try {
                return dispatcher.dispatch(options, observed);
              } finally {
                context.active = false;
              }
            });
          },
        } });
        transports.set(this, attempt);
        owners.set(this, observer);
        observer.sockets.add(this);
        this.addEventListener("open", () => {
          attempt.opened = true;
          attempt.pending = false;
          attempt.failure = undefined;
          if (observer.current === attempt) observer.latest = undefined;
        });
        this.addEventListener("close", (event) => {
          attempt.closed = true;
          if (attempt.socket !== undefined && !attempt.socket.closed) {
            attempt.socket.once("close", () => observer.sockets.delete(this));
          } else {
            observer.sockets.delete(this);
          }
          attempt.pending = false;
          if (attempt.opened) attempt.failure = undefined;
          // These reserved codes are synthesized, never sent in a close frame.
          if (event.code !== 1006 && event.code !== 1005 && event.code !== 1015 && Number.isInteger(event.code)) {
            attempt.failure = { cause: "closed", detail: String(event.code) };
          }
          if (observer.current === attempt) observer.latest = attempt.failure;
        });
      }
    };
  }

  failure(connectGraceExpired: boolean): Failure | undefined {
    const attempt = this.current;
    if (!attempt || attempt.opened) return this.latest;
    // A new retry does not become a timeout just because the overall connect
    // grace already expired. It must itself have spent that long pending.
    if (attempt.pending && connectGraceExpired && Date.now() - attempt.startedAt >= this.timeoutMs) {
      return { cause: "timeout", detail: `${this.timeoutMs / 1000} ${attempt.endpoint}` };
    }
    return this.latest;
  }
}
