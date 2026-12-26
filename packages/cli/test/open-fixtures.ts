/**
 * Fixtures shared by the `ub open` suites: `open.test.ts`, `open-ports.test.ts`
 * and `open-remote.test.ts`. See `open.test.ts` for why the world is real.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createConnection, createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import type { Hub } from "@uberblick/hub";
import type { TokenClaims, TokenScope } from "@uberblick/schema/token";
import { MAX_TOKEN_LIFETIME_SECONDS, importRootSecret, mintToken } from "@uberblick/schema/token";
import { createHub, silentLogger } from "@uberblick/hub";
import { SYNC_PROTOCOL_VERSION, wrapToken } from "@uberblick/schema/protocol";
import { defaultWorkspaceDatabasePath, resolveMcpConfig } from "@uberblick/mcp-server";
import { type InitLock, tryAcquireLock } from "@uberblick/mcp-server/init-lock";
import { resolveStorage } from "@uberblick/mcp-server/storage";
import { ensureWorkspaceBinding } from "@uberblick/mcp-server/workspace-registry";
import { type HistoryRefresherRole, tryAcquireHistoryRefresherRole } from "../../mcp-server/src/history-refresher-role.js";
import { MirrorStore } from "../../mcp-server/src/store.js";
import { SESSION_HEADER } from "../src/open-session.js";
import { probeHubState } from "../src/probes.js";
import type { Sandbox } from "./helpers.js";
import {
  UB_BIN,
  WAIT_TIMEOUT_MS,
  removeTempDirs,
  runUbAsync,
  sandbox,
  waitUntil,
} from "./helpers.js";
import { cleanUpResources, ownChild, ownListener } from "./teardown.js";

export { freePort } from "./helpers.js";

export const WORKSPACE = "b4d1f0a7-3c62-4e91-8f05-7ad2c9e61b38";
export const SECRET = "open-test-signing-secret-9d31fa";

/** What a `ub workspace use` mid-run leaves behind. */
export const REBOUND_WORKSPACE = "c7e2b105-9a48-4d6f-b3e1-5f0c8a71d264";
export const REBOUND_SECRET = "open-test-rotated-secret-4b7c21";
export const FIRST_REMOTE = "wss://first.example.ts.net/ws";
export const SECOND_REMOTE = "wss://second.example.ts.net/ws";

export const hubs: Hub[] = [];
export const listeners: (() => Promise<void>)[] = [];
export const children: (() => Promise<void>)[] = [];

/**
 * A binding without a hub address makes `ub open` start its hub on
 * `ws://localhost:1234`, and a machine has one such port. Suites run in
 * parallel, so a second such hub finds the first one still serving or stopping
 * there and `ub open` refuses. A test that starts its hub on the default holds
 * this lock; `cleanUp` releases it once the test's processes have exited.
 */
const DEFAULT_HUB_LOCK = join(tmpdir(), "uberblick-cli-test-default-hub.lock");
let defaultHub: InitLock | null = null;

export async function holdDefaultHub(): Promise<void> {
  while (defaultHub === null) {
    defaultHub = tryAcquireLock(DEFAULT_HUB_LOCK);
    if (defaultHub === null) {
      clearDeadHolder();
      await delay(50);
    }
  }
}

/** A run killed mid-test leaves its lock behind, naming a process that is gone. */
function clearDeadHolder(): void {
  let pid: number;
  try {
    pid = Number(readFileSync(DEFAULT_HUB_LOCK, "utf8"));
  } catch {
    return;
  }
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    process.kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ESRCH") rmSync(DEFAULT_HUB_LOCK, { force: true });
  }
}

/**
 * Stop everything a test left running and remove its sandboxes. Every `ub
 * open` suite registers it with `afterEach`.
 */
export async function cleanUp(): Promise<void> {
  try {
    await cleanUpResources(
      children.splice(0),
      hubs.splice(0).map((hub) => () => hub.stop()),
      listeners.splice(0),
      historyRoles.splice(0).map((role) => () => role.close()),
      [removeTempDirs],
    );
  } finally {
    defaultHub?.release();
    defaultHub = null;
  }
}

// --- fixtures ----------------------------------------------------------------

const historyRoles: HistoryRefresherRole[] = [];

/**
 * Keep the `ub open` started next from running its background history mirror.
 * The mirror publishes the hub's catalog to the cache that foreground reads
 * return, so a test answering revision requests itself must be their only source.
 * The role lock needs the replica to exist, and an existing replica needs its hub record.
 */
export async function holdHistoryRefresherRole(box: Sandbox, hubUrl: string): Promise<void> {
  await ensureWorkspaceBinding({ workspaceId: WORKSPACE, hubUrl }, box.env);
  const databasePath = defaultWorkspaceDatabasePath(WORKSPACE, box.env);
  new MirrorStore(databasePath, WORKSPACE).close();
  const role = tryAcquireHistoryRefresherRole(databasePath);
  if (role === null) throw new Error("The fixture could not hold the background history role.");
  historyRoles.push(role);
}


/**
 * A second connection to a store a live `ub open` process is serving.
 *
 * That process writes while these tests provoke it, so a connection with
 * SQLite's default zero busy timeout throws `database is locked` on a loaded
 * host instead of waiting the write out. The wait matches the store's own
 * `BUSY_TIMEOUT_MS` (`packages/mcp-server/src/store.ts`).
 */
export function openStore(databasePath: string): DatabaseSync {
  const database = new DatabaseSync(databasePath);
  database.exec("PRAGMA busy_timeout = 5000");
  return database;
}

/**
 * A process holding a port and answering nothing — the unidentified case.
 *
 * It never answers at all, so the probe's verdict does not depend on beating a
 * deadline: no ceiling makes this holder identifiable.
 */
export async function silentListener(port: number): Promise<void> {
  const server = createServer();
  listeners.push(ownListener(server));
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
}

/** A process holding a port and giving one complete HTTP answer to everything. */
export async function answeringListener(
  port: number,
  status: number,
  body: string,
): Promise<void> {
  const server = createHttpServer((_request, response) => {
    response.writeHead(status);
    response.end(body);
  });
  listeners.push(ownListener(server));
  await new Promise<void>((done) => server.listen(port, "127.0.0.1", done));
}

export async function startHub(box: Sandbox, port = 0): Promise<Hub> {
  const hub = await createHub({
    authSecret: SECRET,
    port,
    databasePath: join(box.cwd, "existing-hub.sqlite"),
    log: silentLogger,
    debounce: 20,
    maxDebounce: 200,
    shutdownTimeoutMs: 5_000,
  });
  hubs.push(hub);
  return hub;
}

/** What the web build stamps the protocol it speaks into; `ub open` reads it. */
export const BUILD_STAMP = "uberblick-build.json";

/** Give a fixture bundle the stamp of a build — `version`, or none at all. */
export function stamp(dir: string, version: number | null): void {
  if (version === null) {
    rmSync(join(dir, BUILD_STAMP), { force: true });
    return;
  }
  writeFileSync(join(dir, BUILD_STAMP), JSON.stringify({ syncProtocolVersion: version }), "utf8");
}

/**
 * A bundle the way `ub open` finds one: a directory with an index.html in it —
 * and a stamp saying it speaks the protocol this command does.
 * Everything below serves rather than refuses because of that one line.
 */
export function fixtureBundle(box: Sandbox): string {
  const dir = join(box.cwd, "bundle");
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(
    join(dir, "index.html"),
    "<!doctype html><title>uberblick</title><div id=root></div>\n",
    "utf8",
  );
  writeFileSync(join(dir, "assets", "app.js"), "export const marker = 42;\n", "utf8");
  stamp(dir, SYNC_PROTOCOL_VERSION);
  return dir;
}

/**
 * A `BROWSER` command that records the URL it was handed instead of opening it,
 * and, for a launch page, the address that page redirects to. A finished line
 * in `opened` means both recordings are complete.
 */
export function browserRecorder(box: Sandbox): { command: string; opened: string; redirected: string } {
  const opened = join(box.cwd, "opened.txt");
  const redirected = join(box.cwd, "redirected.txt");
  const command = join(box.cwd, "record-browser.sh");
  writeFileSync(command, [
    "#!/bin/sh",
    `case "$1" in file://*) sed -n 's/.*http-equiv="refresh" content="0;url=\\([^"]*\\)".*/\\1/p' "\${1#file://}" >> ${redirected} ;; esac`,
    `printf '%s\\n' "$1" >> ${opened}`,
    "",
  ].join("\n"), "utf8");
  chmodSync(command, 0o755);
  return { command, opened, redirected };
}

/** Whether a real client can open the workspace's directory room on `hubUrl`. */
export async function hubAnswers(box: Sandbox, hubUrl: string): Promise<boolean> {
  const config = resolveMcpConfig({
    ...box.env,
    WORKSPACE_ID: WORKSPACE,
    HUB_AUTH_TOKEN: SECRET,
    UBERBLICK_DB: join(box.cwd, `probe-${Math.random().toString(36).slice(2)}.sqlite`),
  });
  return (await probeHubState(config, hubUrl)).status === "connected";
}

// --- the running command -----------------------------------------------------

export interface Running {
  /** The served origin's root, without the printed launch fragment. */
  url: string;
  /** The address exactly as the banner printed it. */
  printed: string;
  /** The printed address's one-time launch secret; null for unbound serving. */
  launch: string | null;
  stdout: () => string;
  stderr: () => string;
  /** The command's own terminal outcome, without sending it a signal. */
  wait: () => Promise<{ status: number | null; signal: string | null }>;
  /** SIGINT, then the exit status — what Ctrl-C in a terminal does. */
  interrupt: () => Promise<{ status: number | null; signal: string | null }>;
}

export const BANNER = /^web {8}(http:\/\/\S+)$/m;

/**
 * Start `ub open` and resolve once it is actually serving.
 *
 * The banner is the readiness signal, and it is printed after both ports are
 * bound — so a test that has this handle can make a request without polling.
 */
export async function open(
  box: Sandbox,
  args: string[],
  extraEnv: NodeJS.ProcessEnv = {},
  cliBin = UB_BIN,
): Promise<Running> {
  seedSession({ ...box.env, ...extraEnv });
  const child = spawn(process.execPath, [cliBin, "open", ...args], {
    cwd: box.cwd,
    env: { ...box.env, ...extraEnv },
  });
  children.push(ownChild(child));

  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString("utf8");
  });
  const exited = new Promise<{ status: number | null; signal: string | null }>(
    (done) => {
      child.on("close", (status, signal) => done({ status, signal }));
    },
  );
  let over = false;
  void exited.then(() => {
    over = true;
  });

  try {
    await waitUntil("`ub open` to print its banner", () => {
      if (over) throw new Error("ub open exited before it served");
      return BANNER.test(stdout);
    });
  } catch (reason) {
    child.kill("SIGKILL");
    const said = reason instanceof Error ? reason.message : String(reason);
    throw new Error(`${said}:\n${stdout}${stderr}`);
  }

  const printed = BANNER.exec(stdout)?.[1];
  if (printed === undefined) throw new Error(`ub open named no URL:\n${stdout}`);
  const [url = printed, fragment] = printed.split("#");
  return {
    url,
    printed,
    launch: fragment === undefined ? null : new URLSearchParams(fragment).get("launch"),
    stdout: () => stdout,
    stderr: () => stderr,
    wait: () => exited,
    interrupt: async () => {
      child.kill("SIGINT");
      await waitUntil("`ub open` to exit after Ctrl-C", () => over);
      return await exited;
    },
  };
}

/**
 * Start `ub open` and interrupt it the moment `when` says so.
 *
 * Deliberately does not wait for the banner: the window this exists to test is
 * the one *before* there is one — after the hub has bound its socket and before
 * the command is fully up — and waiting on the hub's own port is what makes
 * hitting that window repeatable rather than a matter of timing.
 */
export async function interruptWhen(
  box: Sandbox,
  args: string[],
  extraEnv: NodeJS.ProcessEnv,
  when: () => Promise<void>,
): Promise<{ status: number | null; signal: string | null; output: string }> {
  const child = spawn(process.execPath, [UB_BIN, "open", ...args], {
    cwd: box.cwd,
    env: { ...box.env, ...extraEnv },
  });
  children.push(ownChild(child));
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  child.stderr.on("data", (chunk: Buffer) => {
    output += chunk.toString("utf8");
  });
  const exited = new Promise<{
    status: number | null;
    signal: string | null;
    output: string;
  }>((done) => {
    child.on("close", (status, signal) => done({ status, signal, output }));
  });
  let over = false;
  void exited.then(() => {
    over = true;
  });

  await when();
  child.kill("SIGINT");
  await waitUntil(
    "`ub open` to exit after an interrupt while it was still coming up",
    () => over,
  );
  return await exited;
}

/** Resolve once something is listening on `port` — here, the hub `ub open` started. */
export async function untilBound(port: number): Promise<void> {
  await waitUntil(
    `the hub \`ub open\` starts to bind port ${port}`,
    () => new Promise<boolean>((resolve) => {
      // Observing startup must not bind the socket the child is trying to acquire.
      const socket = createConnection({ host: "127.0.0.1", port });
      socket.once("connect", () => { socket.destroy(); resolve(true); });
      socket.once("error", () => { socket.destroy(); resolve(false); });
    }),
  );
}

/** Run `ub open` expecting it to refuse, and hand back what it said. */
export async function openFails(
  box: Sandbox,
  args: string[],
  extraEnv: NodeJS.ProcessEnv = {},
): Promise<{ status: number | null; output: string; stdout: string; stderr: string }> {
  const run = await runUbAsync(["open", ...args], box, extraEnv, WAIT_TIMEOUT_MS);
  return run;
}

/**
 * A sandbox that can start a hub: a workspace, a signing secret, a fixture
 * bundle, a hub database of its own, and no browser.
 */
export function configured(): {
  box: Sandbox;
  env: NodeJS.ProcessEnv;
  bundle: string;
} {
  const box = sandbox({
    projectBinding: { workspaceId: WORKSPACE, hubUrl: null },
    credentials: { signingSecret: SECRET },
  });
  const bundle = fixtureBundle(box);
  return {
    box,
    bundle,
    env: {
      UBERBLICK_WEB_DIST: bundle,
      // Never the repository's own packages/hub/data/hub.sqlite.
      HUB_DB_PATH: join(box.cwd, "started-hub.sqlite"),
      BROWSER: "none",
      // Existing config-document proofs should not read the runner's git name.
      GIT_CONFIG_GLOBAL: join(box.cwd, "no-global.gitconfig"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_COUNT: "0",
      GIT_DIR: undefined,
      GIT_WORK_TREE: undefined,
    },
  };
}

export async function get(url: string): Promise<Response> {
  return await fetch(url, { cache: "no-store" });
}

export async function getWithHost(
  url: string,
  host: string | null,
  authorization?: string,
): Promise<{ status: number; headers: NodeJS.Dict<string | string[]>; body: string }> {
  return await new Promise((resolve, reject) => {
    const request = httpRequest(
      url,
      {
        method: "GET",
        ...(host === null ? { setHost: false } : {}),
        headers: {
          ...(host === null ? {} : { host }),
          ...(authorization === undefined ? {} : bearer(authorization)),
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    request.on("error", reject);
    request.end();
  });
}

/** This machine's config directory — the one the sandbox points XDG at. */
export function configDir(box: Sandbox): string {
  return join(box.configHome, "uberblick");
}

/**
 * Rebind this project, the way `ub workspace use` leaves it:
 * a different endpoint, workspace and signing secret, across both files.
 */
export function rebind(
  box: Sandbox,
  binding: { hubUrl: string; workspace: string; signingSecret: string },
): void {
  const dir = configDir(box);
  mkdirSync(dir, { recursive: true });
  writeCredentials(box, binding.signingSecret);
  writeBinding(box, binding.hubUrl, binding.workspace);
}

export function writeCredentials(box: Sandbox, signingSecret: string): void {
  const dir = configDir(box);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "credentials.json"),
    `${JSON.stringify({ signingSecret }, null, 2)}\n`,
    "utf8",
  );
  chmodSync(join(dir, "credentials.json"), 0o600);
}

export function writeBinding(box: Sandbox, hubUrl: string, workspace: string): void {
  writeFileSync(
    join(box.cwd, ".uberblick.json"),
    `${JSON.stringify({ workspaceId: workspace, hubUrl }, null, 2)}\n`,
    "utf8",
  );
}

export function servingDocumentOf(
  appUrl: string,
  remoteHubUrl: string,
  workspace: string,
  rebound = false,
  otherWorkspaces: Record<string, { remoteHubUrl: string | null }> = {},
): string {
  const hubUrl = appUrl.replace(/^http:/, "ws:").replace(/\/$/, "");
  return JSON.stringify({
    hubUrl,
    workspaces: [workspace, ...Object.keys(otherWorkspaces)],
    hubAuthToken: "",
    remoteHubUrl,
    ...(rebound ? { rebound: true } : {}),
    servedWorkspaces: {
      [workspace]: { name: null, localOnly: false, remoteHubUrl },
      ...Object.fromEntries(Object.entries(otherWorkspaces).map(([id, entry]) => [id, {
        name: null, localOnly: entry.remoteHubUrl === null, remoteHubUrl: entry.remoteHubUrl,
      }])),
    },
    defaultPresenceName: userInfo().username,
  });
}

export async function authMessage(
  key: string,
  scope: TokenScope = "read-only",
  options: {
    secret?: string;
    workspace?: string;
    protocolVersion?: number;
  } = {},
): Promise<string> {
  const token = await mintToken(
    await importRootSecret(options.secret ?? key),
    {
      typ: "room",
      sub: "open-api-test",
      workspace: options.workspace ?? WORKSPACE,
      scope,
      kid: null,
      lifetimeSeconds: MAX_TOKEN_LIFETIME_SECONDS,
    },
  );
  return wrapToken(token, options.protocolVersion ?? SYNC_PROTOCOL_VERSION);
}

export async function forgedAuthMessage(key: string, claims: TokenClaims): Promise<string> {
  const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
  const signature = await crypto.subtle.sign(
    "HMAC",
    await importRootSecret(key),
    new TextEncoder().encode(payload),
  );
  return wrapToken(`${payload}.${Buffer.from(signature).toString("base64url")}`);
}

/**
 * A browser session these suites' API requests name, stored the way `ub open`
 * persists one, so tests about other API contracts need not trade a launch.
 */
export const SESSION = "open-test-session-0123456789abcdefghijklmno";

export function seedSession(env: NodeJS.ProcessEnv): void {
  const directory = join(resolveStorage({ env }).configDir, "browser-sessions");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, createHash("sha256").update(SESSION).digest("hex"));
  writeFileSync(path, `${Date.now() + 24 * 60 * 60_000}\n`, { mode: 0o600 });
}

export function bearer(auth: string): Record<string, string> {
  return { authorization: `Bearer ${auth}`, [SESSION_HEADER]: SESSION };
}
