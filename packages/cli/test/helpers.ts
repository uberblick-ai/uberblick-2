/**
 * Test rig.
 *
 * The interesting behaviour of a CLI is what a process does — its exit code,
 * what lands on stdout, what lands on stderr — so most suites here spawn the
 * real `ub` binary against a throwaway XDG home rather than calling a function.
 *
 * The inherited environment is scrubbed of every variable `ub` resolves. A
 * developer running these tests almost certainly has `HUB_URL` and
 * `HUB_AUTH_TOKEN` exported (that is what `fnox exec` and `mise` do), and
 * `HUB_AUTH_TOKEN` alone would turn every "no configuration" assertion into a
 * test of their machine — including a hub connection to their real corpus.
 */

import { type SpawnSyncReturns, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inject } from "vitest";
import { waitUntil as waitForCondition } from "../../mcp-server/test/lifecycle.js";
import { findProjectConfig } from "@uberblick/mcp-server/project-binding";
import { HUB_PROOF_HEADER, signHubProof } from "@uberblick/hub/hub-proof";

declare module "vitest" {
  export interface ProvidedContext {
    boundFixtureRoot: string;
    testPortOffset: number;
  }
}

/** The package root, so a test can spawn `bin/ub.mjs` the way a user would. */
export const PACKAGE_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/**
 * The launcher a checkout ships, resolving tsx relative to itself.
 *
 * `test/launcher.test.ts` is what still spawns it. The bulk of the suite goes
 * through {@link UB_BIN} below, because paying for a tsx registration and a
 * fresh transpile of three packages in every child is a tenth of a second times
 * several hundred spawns.
 */
export const SHIPPED_UB = join(PACKAGE_ROOT, "bin", "ub.mjs");

/**
 * The built `ub`, written once per `vitest run` by `test/global-setup.ts`.
 *
 * One directory below the package root on purpose — the same depth as
 * `src/*.ts` — so the three `import.meta.url`-relative resolutions in
 * `version.ts`, `starter.ts` and `open.ts` land where they land from source.
 */
export const BUILT_UB = join(PACKAGE_ROOT, ".test-build", "ub.mjs");

/** What {@link runUb} and {@link runUbAsync} spawn. */
export const UB_BIN = BUILT_UB;

/** The repository root, so a test can read the real `.gitignore`. */
export const REPO_ROOT = dirname(dirname(PACKAGE_ROOT));

/** Everything `ub` resolves from the environment, removed before every run. */
const RESOLVED_VARIABLES = [
  "UB_WORKSPACE_ID",
  "UB_HUB_URL",
  "UB_INSECURE_HUBS",
  "UB_AGENT_SESSION",
  "WORKSPACE_ID",
  "HUB_URL",
  "HUB_AUTH_TOKEN",
  "HUB_ADMISSION",
  "UBERBLICK_DB",
  // The diagnostic reading reports the database a hub started here would open, and
  // `ub open` starts one with it — and inside this checkout mise exports it
  // from `[env]` for every contributor and every CI run, so leaving it in
  // would make those assertions a test of the runner's mise config. A suite
  // that wants one passes it through `extraEnv`, which is applied after this.
  "HUB_DB_PATH",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
] as const;

const tempDirs: string[] = [];

export function removeTempDirs(): void {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
}

export interface SandboxFiles {
  /** The complete workspace and hub binding in `.uberblick.json`. */
  projectBinding?: unknown;
  /** `$XDG_CONFIG_HOME/uberblick/config.json`. */
  userConfig?: unknown;
  /** `$XDG_CONFIG_HOME/uberblick/credentials.json`. */
  credentials?: unknown;
  /** Raw text instead of JSON, for the malformed-file cases. */
  raw?: { projectBinding?: string; userConfig?: string; credentials?: string };
  /**
   * Mode to force on credentials.json instead of the 0600 a correct install
   * has — how a test asks for a file `ub` is supposed to refuse.
   */
  credentialsMode?: number;
  /**
   * Make the working directory look like an uberblick checkout: `mise.toml` and
   * a root `package.json` named `uberblick`, for source-checkout command and
   * bundle checks. Both markers are needed, so a bare mise project does not
   * qualify.
   */
  checkout?: boolean;
}

export interface Sandbox {
  /** The working directory `ub` runs in. */
  cwd: string;
  configHome: string;
  dataHome: string;
  /** A scrubbed environment pointing at this sandbox. */
  env: NodeJS.ProcessEnv;
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function writeText(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, "utf8");
}

export function sandbox(files: SandboxFiles = {}): Sandbox {
  return createSandbox(inject("boundFixtureRoot"), {
    ...files,
    projectBinding: files.projectBinding !== undefined
      ? files.projectBinding
      : { workspaceId: randomUUID(), hubUrl: null },
  });
}

/**
 * Only for assertions that require no project file or no selected workspace.
 * These folders are siblings of the suite's bound parent, never below it.
 * Refuse an unsafe TMPDIR before any command can adopt or rewrite an operator's
 * file. Moving launcher scratch outside the checkout belongs to ub-agents.
 */
export function unboundSandbox(files: SandboxFiles = {}): Sandbox {
  if (findProjectConfig(tmpdir()) !== null) {
    throw new Error("Unbound CLI fixtures require TMPDIR with no ancestor .uberblick.json; no command was run.");
  }
  return createSandbox(tmpdir(), files);
}

function createSandbox(parent: string, files: SandboxFiles): Sandbox {
  // `ub` reports the paths it resolves, so a symlinked TMPDIR (macOS's
  // /var -> /private/var) must not differ from the paths tests expect.
  const root = realpathSync(mkdtempSync(join(parent, "uberblick-cli-")));
  tempDirs.push(root);

  const cwd = join(root, "checkout");
  const configHome = join(root, "config");
  const dataHome = join(root, "data");
  mkdirSync(cwd, { recursive: true });

  const userConfigPath = join(configHome, "uberblick", "config.json");
  const credentialsPath = join(configHome, "uberblick", "credentials.json");

  if (files.checkout === true) {
    writeText(join(cwd, "mise.toml"), "[env]\n");
    writeJson(join(cwd, "package.json"), { name: "uberblick", private: true });
  }
  if (files.projectBinding !== undefined) writeJson(join(cwd, ".uberblick.json"), files.projectBinding);
  if (files.raw?.projectBinding !== undefined) writeText(join(cwd, ".uberblick.json"), files.raw.projectBinding);
  if (files.userConfig !== undefined) writeJson(userConfigPath, files.userConfig);
  if (files.credentials !== undefined) writeJson(credentialsPath, files.credentials);
  if (files.raw?.userConfig !== undefined) writeText(userConfigPath, files.raw.userConfig);
  if (files.raw?.credentials !== undefined) writeText(credentialsPath, files.raw.credentials);

  // A credentials file others can read is refused, so the sandbox writes the
  // mode a correct install has — `writeFileSync` would leave it at the umask's
  // 0644 and quietly make every credential test a test of the refusal path.
  const wroteCredentials =
    files.credentials !== undefined || files.raw?.credentials !== undefined;
  if (wroteCredentials || files.credentialsMode !== undefined) {
    chmodSync(credentialsPath, files.credentialsMode ?? 0o600);
  }

  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of RESOLVED_VARIABLES) {
    delete env[key];
  }
  // The deadlines `ub` spends waiting on a remote, capped at a duration this
  // suite chose rather than the ones a person on a tethered laptop needs
  // (`src/budget.ts`). The refusals these suites assert are only *reachable* by
  // sitting out a budget — a hub that accepts a socket and never serves the
  // room — and at their product values that is 5 s or 15 s per assertion.
  //
  // Not every deadline: `init-lock.ts` waits for a live sibling `ub workspace create` to
  // finish writing, and shortening that makes a run give up on a lock somebody
  // is still legitimately holding. `src/budget.ts` states the boundary.
  //
  // A ceiling, never a floor: it shortens waits and lengthens nothing.
  //
  // The 400 ms ceiling bounds ordinary loopback waits. Tests needing longer
  // waits pass their own ceiling through `extraEnv`.
  //
  // The suites' *own* clients — the hubs they start, the replicas they verify
  // with — import `resolveMcpConfig` straight from `@uberblick/mcp-server` and
  // keep the full budgets. This ceiling is for the `ub` under test.
  env.UB_TEST_MAX_WAIT_MS = "400";
  // HOME too: it is where the XDG defaults point, so a test that forgets to set
  // XDG_CONFIG_HOME must still not read the developer's real configuration.
  env.HOME = root;
  env.XDG_CONFIG_HOME = configHome;
  env.XDG_DATA_HOME = dataHome;

  return { cwd, configHome, dataHome, env };
}

/**
 * The ceiling for a suite that starts no hub at all, applied to `box`.
 *
 * With nothing listening, every bounded wait for a hub is a wait for an answer
 * that cannot come. Commands probing `ws://localhost:1234` each wait the full
 * ceiling above. A ceiling
 * near zero reaches the same honest "no hub" answer at once. Only for suites
 * where no test starts a hub: a real one on loopback needs the 400 ms.
 */
export function hubless<T extends Sandbox>(box: T): T {
  box.env.UB_TEST_MAX_WAIT_MS = "25";
  return box;
}

/** Update the endpoint of an explicitly selected project workspace. */
export function pointAt(box: Sandbox, hubUrl: string): void {
  const path = join(box.cwd, ".uberblick.json");
  const current = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  if (typeof current.workspaceId !== "string") {
    throw new Error("pointAt requires an explicit project workspace binding");
  }
  writeFileSync(path, `${JSON.stringify({ ...current, hubUrl }, null, 2)}\n`, {
    mode: 0o600,
  });
}

export interface Run {
  status: number | null;
  stdout: string;
  stderr: string;
  /** Both streams, for "this string appears nowhere" assertions. */
  output: string;
}

/**
 * Run `ub` to completion in a sandbox.
 *
 * **`spawnSync` blocks this process's event loop.** A test that runs a hub
 * in-process and then calls this will watch the child fail to connect to it and
 * report `hub-down` against a hub that is, from anywhere else, plainly up —
 * because nothing in this process can accept the connection until the child has
 * exited. Use {@link runUbAsync} whenever the `ub` under test has to talk to
 * something this process is serving.
 */
export function runUb(
  args: string[],
  box: Sandbox,
  extraEnv: NodeJS.ProcessEnv = {},
): Run {
  const result: SpawnSyncReturns<string> = spawnSync(
    process.execPath,
    [UB_BIN, ...args],
    {
      cwd: box.cwd,
      env: { ...box.env, ...extraEnv },
      encoding: "utf8",
      timeout: 25_000,
    },
  );
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  return { status: result.status, stdout, stderr, output: `${stdout}${stderr}` };
}

/**
 * Which `ub` command a run was, for a diagnostic — the subcommand path only.
 *
 * Never the whole argument list: `ub workspace use` accepts a URL, and the URLs the
 * remote suite feeds it carry passwords and tokens on purpose. A message that
 * echoed argv would print one into CI output the first time a machine was slow,
 * which is the leak those very tests exist to forbid.
 */
function commandOf(args: string[]): string {
  const path: string[] = [];
  for (const token of args) {
    if (token.startsWith("-") || path.length === 2) break;
    path.push(token);
  }
  return path.join(" ");
}

/**
 * The same, without blocking — so a test can have two `ub` processes racing each
 * other, which is the only way to observe what concurrent runs do to a file they
 * both write.
 */
export function runUbAsync(
  args: string[],
  box: Sandbox,
  extraEnv: NodeJS.ProcessEnv = {},
  // A bridge command against a hub that never answers spends its whole sync
  // budget before it can honestly refuse, which is longer than any other `ub`
  // invocation takes.
  timeoutMs = 25_000,
  // Everything the run has said on stderr so far, on every chunk. How a test
  // waits for the run to reach a point it announces — a lock it has started
  // waiting for — instead of guessing at it with a sleep.
  onStderr: (stderr: string) => void = () => {},
): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [UB_BIN, ...args], {
      cwd: box.cwd,
      env: { ...box.env, ...extraEnv },
      timeout: timeoutMs,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
      onStderr(stderr);
    });
    child.on("error", reject);
    // `close`, not `exit`: both pipes have to be drained before the output is
    // complete, and a test asserting "the secret appears nowhere" on a truncated
    // capture would pass for the wrong reason.
    child.on("close", (status) => {
      // `killed` rather than a signal: `spawn`'s timeout is the only thing that
      // kills this child, and a process that died of a signal nobody sent it
      // crashed — reporting that as slowness would send the reader after the
      // wrong bug. Say which run ran out of time, because a bare null status
      // reads as a crash too.
      if (child.killed) {
        stderr += `\ntimed out waiting for \`ub ${commandOf(args)}\` to exit within ${timeoutMs}ms\n`;
      }
      resolve({ status, stdout, stderr, output: `${stdout}${stderr}` });
    });
  });
}

/** A hub address nothing listens on: `ub status` must not wait on the network. */
export const DEAD_HUB_URL = "ws://127.0.0.1:1";

/**
 * Where {@link freePort} picks: below 32768, outside the default ephemeral
 * ranges (Linux starts there, macOS at 49152), in one slice per concurrent
 * worker.
 */
export const TEST_PORTS = { first: 20_000, count: 12_000, perWorker: 100 };
let portCursor = Math.floor(Math.random() * TEST_PORTS.perWorker);

/**
 * A loopback port nothing is listening on, for a test to hand to `ub`.
 *
 * Not `listen(0)`: a port read back from that and released is in the kernel's
 * ephemeral range, which every in-process hub and client socket draws from
 * too. On a busy host one of them can take it before the `ub` under test binds
 * it, and `ub open` rightly refuses an occupied port. Only explicit
 * picks land below that range. Each worker walks its own slice, rotated by an
 * offset drawn once per run, so one suite's workers never pick alike. A random
 * starting step per file scatters picks between suites sharing the host.
 */
export async function freePort(): Promise<number> {
  const worker = Number(process.env.VITEST_POOL_ID ?? "1");
  const slice = inject("testPortOffset") + worker * TEST_PORTS.perWorker;
  for (let tried = 0; tried < TEST_PORTS.perWorker; tried += 1) {
    const step = portCursor++ % TEST_PORTS.perWorker;
    const port = TEST_PORTS.first + ((slice + step) % TEST_PORTS.count);
    if (await canListen(port)) return port;
  }
  throw new Error("no free port in this worker's test slice");
}

async function canListen(port: number): Promise<boolean> {
  const server = createServer();
  return await new Promise((done) => {
    server.once("error", () => done(false));
    server.listen(port, "127.0.0.1", () => server.close(() => done(true)));
  });
}

/**
 * Two signing secrets to put in conflicting layers, and never to find again.
 *
 * Distinct, and of different lengths, so a report that leaked *either* one —
 * or either one's size — is caught rather than hidden by the other. Opaque by
 * construction: every four-character window carries an uppercase letter and a
 * digit, so no fragment of one can turn up inside a lowercase uuid, a hex
 * digest or a path and fail a run for a coincidence. The lengths are 64 and
 * 72, above every field of a log timestamp, so a bare `64` in the output is a
 * leak and not a clock.
 */
export const SECRET_IN_ENV =
  "K7yJ8tG7iE7xB7kW3gG4uH5xR5gS5xV8zX8wA5nY6eJ4uK5vS2yL4jV2bX5nA7rG";
export const SECRET_ON_FILE =
  "W5tA6bD4tF6rM3vD9xA2bR3iM4zX7xS8zC7pB9rZ9gV3jV3uE9sT4jY8xF6nL2cX3iT2pT6y";

/**
 * Every trace of `secret` left in `text`. Empty is the only passing answer.
 *
 * A secret does not have to be printed whole to be leaked: a prefix, a suffix,
 * a middle, a "first 8 characters" or a "32-character secret" all narrow it,
 * and a test that only rejects the complete value would pass for every one of
 * them. So the check is every four-character fragment — the shortest worth
 * calling a leak, and enough to catch any longer one, which contains one —
 * plus the length as a standalone number.
 */
export function tracesOf(secret: string, text: string): string[] {
  const found = new Set<string>();
  for (let start = 0; start + 4 <= secret.length; start += 1) {
    const fragment = secret.slice(start, start + 4);
    if (text.includes(fragment)) {
      found.add(fragment);
    }
  }
  // Bounded, because a hex uuid or a temp directory can carry the same two
  // digits by accident; a leak of the size reads as a number in prose.
  if (new RegExp(`\\b${secret.length}\\b`).test(text)) {
    found.add(`length ${secret.length}`);
  }
  return [...found];
}

/**
 * How long one awaited condition gets before the wait gives up.
 *
 * Generous rather than tight, and deliberately so: these suites spawn real
 * processes that bind real sockets and open real SQLite files, and the review
 * container runs every package's suite at once on whatever cores are left. A
 * deadline sized for a quiet machine turns load into a red gate, which trains
 * everyone to re-run — and a re-run habit is how a real regression eventually
 * walks through. What has to stay sharp is the *message*, not the clock: a wait
 * that expires still names the condition it was waiting for, so a genuine hang
 * is still reported as one, just later.
 */
export const WAIT_TIMEOUT_MS = 30_000;

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Wait for `predicate`, polling. Throws with `label` on timeout. */
export async function waitUntil(
  label: string,
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = WAIT_TIMEOUT_MS,
): Promise<void> {
  await waitForCondition(label, predicate, timeoutMs);
}

/** Resolve with everything a socket sends up to and including the end of its HTTP head. */
function readHead(socket: Socket): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let head = Buffer.alloc(0);
    const onData = (chunk: Buffer): void => {
      head = Buffer.concat([head, chunk]);
      if (!head.includes("\r\n\r\n")) return;
      socket.off("data", onData);
      socket.pause();
      resolve(head);
    };
    socket.on("data", onData);
    socket.once("close", () => reject(new Error("closed before its HTTP head")));
  });
}

/**
 * Pipe a client to a loopback hub as a TCP proxy holding the hub's secret
 * would. The hub's proof names the address the hub was reached on, so a
 * proxy on another port re-signs it for its own address.
 */
export function pipeThroughProvingProxy(socket: Socket, upstream: Socket, secret: string): void {
  void (async () => {
    const request = await readHead(socket);
    const challenge = /^x-uberblick-hub-challenge:\s*(\S+)\r$/im.exec(request.toString("latin1"))?.[1] ?? "";
    upstream.write(request);
    socket.resume();
    socket.pipe(upstream);
    const answer = await readHead(upstream);
    const proof = signHubProof(secret, { challenge, address: socket.localAddress ?? "", port: socket.localPort ?? 0 });
    const rewritten = answer.toString("latin1").replace(
      new RegExp(`^${HUB_PROOF_HEADER}:[^\r]*\r$`, "im"),
      `${HUB_PROOF_HEADER}: ${proof ?? ""}\r`,
    );
    socket.write(Buffer.from(rewritten, "latin1"));
    upstream.resume();
    upstream.pipe(socket);
  })().catch(() => { socket.destroy(); upstream.destroy(); });
}
