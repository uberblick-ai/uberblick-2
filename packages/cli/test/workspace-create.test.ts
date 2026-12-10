/** Local creation keeps its signing secret private and publishes only a complete seed. */
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { defaultWorkspaceDatabasePath, readWorkspaceName, resolveMcpConfig, syncWorkspace } from "@uberblick/mcp-server";
import { afterAll, expect, it } from "vitest";
import { credentialsPath, resolveConfig } from "@uberblick/mcp-server/project-config";
import { initLockPath } from "@uberblick/mcp-server/init-lock";
import { runUb, removeTempDirs, runUbAsync, sandbox, unboundSandbox, waitUntil, type Run, type Sandbox } from "./helpers.js";
import type { UninstallHost } from "../src/uninstall.js";
import { runInProcess } from "./in-process.js";
import { fixture } from "./auth-fixtures.js";

afterAll(removeTempDirs);

const PREVIOUS = "4d8e2f11-6a73-4c95-8b20-9e1f5c3a7d64";
const SECRET = "synthetic-existing-create-secret";

function binding(box: Sandbox): { workspaceId: string; hubUrl: null } {
  return JSON.parse(readFileSync(join(box.cwd, ".uberblick.json"), "utf8"));
}

async function checkWorkspace(box: Sandbox, name: string, noStarters = false): Promise<void> {
  const selected = binding(box);
  expect(selected.hubUrl).toBeNull();
  await checkCreatedWorkspace(box, selected.workspaceId, name, noStarters);
}

async function checkCreatedWorkspace(box: Sandbox, workspaceId: string, name: string, noStarters = false): Promise<void> {
  const config = resolveMcpConfig({ ...box.env, WORKSPACE_ID: workspaceId });
  expect(readWorkspaceName(config.databasePath, config.workspaceId)).toBe(name);
  const { entries } = await syncWorkspace({ ...config, authSecret: null });
  expect(entries.map(doc => doc.title).sort()).toEqual(noStarters
    ? ["Writing pages"]
    : ["How to Use It", "Welcome to Uberblick", "Writing pages"]);
}

function createdWorkspace(run: Run): string {
  const id = run.stdout.match(/^created\s+.*\(([0-9a-f-]{36}), local\)$/m)?.[1];
  expect(id, run.output).toBeDefined();
  return id!;
}

/** Hold a real create at seed reading or just before its publication lock. */
function pauseCreate(box: Sandbox, phase: "seed" | "publication") {
  const ready = join(box.cwd, `${phase}-ready`);
  const release = join(box.cwd, `${phase}-release`);
  const preload = join(box.cwd, `pause-${phase}.mjs`);
  writeFileSync(preload, `
import { createRequire, syncBuiltinESMExports } from "node:module";
import { basename } from "node:path";
const fs = createRequire(import.meta.url)("node:fs");
const readdir = fs.readdirSync;
const open = fs.openSync;
let seedRead = false;
let paused = false;
function pause() {
  if (paused) return;
  paused = true;
  fs.writeFileSync(${JSON.stringify(ready)}, "");
  const deadline = Date.now() + 20000;
  const sleeper = new Int32Array(new SharedArrayBuffer(4));
  while (!fs.existsSync(${JSON.stringify(release)})) {
    if (Date.now() >= deadline) throw new Error("create ${phase} barrier timed out");
    Atomics.wait(sleeper, 0, 0, 10);
  }
}
fs.readdirSync = (path, ...args) => {
  if (basename(String(path)) === "templates") {
    seedRead = true;
    ${phase === "seed" ? "pause();" : ""}
  }
  return readdir(path, ...args);
};
fs.openSync = (path, ...args) => {
  ${phase === "publication" ? 'if (seedRead && basename(String(path)) === ".init.lock") pause();' : ""}
  return open(path, ...args);
};
syncBuiltinESMExports();
`);
  return {
    env: { NODE_OPTIONS: `--import ${pathToFileURL(preload).href}` },
    ready: () => waitUntil(`create paused at ${phase}`, () => existsSync(ready), 15_000),
    release: () => writeFileSync(release, ""),
  };
}

it.each([false, true])("creates a private secret that the next MCP process resolves, without dialing a hub: no starters %s", async noStarters => {
  const box = unboundSandbox();
  const preload = join(box.cwd, "refuse-network.mjs");
  writeFileSync(preload, `
import { Socket } from "node:net";
Socket.prototype.connect = () => { throw new Error("workspace create tried to dial a hub"); };
`);
  const created = runUb(["workspace", "create", "Project notes", ...(noStarters ? ["--no-starters"] : [])], box, {
    NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`,
  });
  expect(created.status, created.output).toBe(0);
  const path = credentialsPath(box.env);
  const credential = JSON.parse(readFileSync(path, "utf8"));
  expect(credential.signingSecret).toMatch(/^[0-9a-f]{64}$/);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(created.output).not.toContain(credential.signingSecret);
  const resolved = resolveConfig({ env: box.env, cwd: box.cwd });
  expect(resolveMcpConfig(resolved.env).authSecret).toBe(credential.signingSecret);
  await checkWorkspace(box, "Project notes", noStarters);
});

it.each([false, true])("uses an environment secret without writing credentials: existing file %s", async (onFile) => {
  const box = unboundSandbox(onFile ? {
    credentials: { signingSecret: "other-synthetic-secret", hubLogins: {} },
    credentialsMode: 0o644,
  } : {});
  const path = credentialsPath(box.env);
  const before = onFile ? readFileSync(path) : null;
  const created = await runInProcess(["workspace", "create", "Environment notes"], box, { HUB_AUTH_TOKEN: SECRET });
  expect(created.status, created.output).toBe(0);
  expect(created.output).not.toContain(SECRET);
  if (onFile) {
    expect(readFileSync(path)).toEqual(before);
    expect(statSync(path).mode & 0o777).toBe(0o644);
  } else {
    expect(existsSync(path)).toBe(false);
  }
  await checkWorkspace(box, "Environment notes");
});

it("uses the existing secret and leaves name and colour settings untouched", async () => {
  const box = sandbox({
    credentials: { signingSecret: SECRET, hubLogins: {} },
    userConfig: { displayName: "Synthetic person", color: "#0e8085", other: "unchanged" },
  });
  const path = credentialsPath(box.env);
  const config = join(box.configHome, "uberblick", "config.json");
  const before = readFileSync(path);
  const settings = readFileSync(config);
  const modified = statSync(path).mtimeMs;
  const created = await runInProcess(["workspace", "create", "Another workspace"], box);
  expect(created.status, created.output).toBe(0);
  expect(readFileSync(path)).toEqual(before);
  expect(statSync(path).mtimeMs).toBe(modified);
  expect(readFileSync(config)).toEqual(settings);
  expect(created.output).not.toContain(SECRET);
  await checkWorkspace(box, "Another workspace");
});

it.each(["same", "different"] as const)("serializes two creates, preserving hub logins and one secret for both projects: %s directory", async directory => {
  const login = fixture([PREVIOUS]);
  const first = sandbox({
    projectBinding: { workspaceId: PREVIOUS, hubUrl: null },
    credentials: { hubLogins: { "https://hub.example.test": login }, extra: "keep" },
  });
  const second = unboundSandbox();
  // Two projects on one computer share the same private credential store.
  const otherProject = directory === "same" ? first : { ...first, cwd: second.cwd };
  const previous = readFileSync(join(first.cwd, ".uberblick.json"));
  const barrier = pauseCreate(first, "seed");
  const pending = [runUbAsync(["workspace", "create", "First project"], first, barrier.env)];
  const runs: Run[] = [];
  try {
    await barrier.ready();
    expect(readFileSync(join(first.cwd, ".uberblick.json"))).toEqual(previous);
    const started = Date.now();
    const next = runUbAsync(["workspace", "create", "Second project"], otherProject);
    pending.push(next);
    const completed = await next;
    expect(completed.status, completed.output).toBe(0);
    // Keep the first seed live beyond the contender's real lock deadline.
    await waitUntil("first seed outlasted the configuration lock wait", () => Date.now() - started > 2_000);
    if (directory === "different") expect(readFileSync(join(first.cwd, ".uberblick.json"))).toEqual(previous);
    await checkCreatedWorkspace(first, createdWorkspace(completed), "Second project");
    barrier.release();
    runs.push(await pending[0]!, completed);
  } finally {
    barrier.release();
    await Promise.allSettled(pending);
  }
  for (const run of runs) expect(run.status, run.output).toBe(0);
  const credential = JSON.parse(readFileSync(credentialsPath(first.env), "utf8"));
  expect(credential).toEqual({
    signingSecret: expect.stringMatching(/^[0-9a-f]{64}$/),
    hubLogins: { "https://hub.example.test": login }, extra: "keep",
  });
  for (const box of [first, otherProject]) {
    expect(resolveConfig({ env: box.env, cwd: box.cwd }).env.HUB_AUTH_TOKEN).toBe(credential.signingSecret);
  }
  for (const run of runs) expect(run.output).not.toContain(credential.signingSecret);
  const ids = runs.map(createdWorkspace);
  expect(new Set(ids).size).toBe(2);
  expect(binding(first).workspaceId).toBe(ids[0]);
  expect(binding(otherProject).workspaceId).toBe(ids[directory === "same" ? 0 : 1]);
  await checkWorkspace(first, "First project");
  await checkCreatedWorkspace(otherProject, ids[1]!, "Second project");
});

it.each(["seed", "publication"] as const)("keeps removal and uninstall away from a create through %s", async phase => {
  const box = sandbox({ projectBinding: { workspaceId: PREVIOUS, hubUrl: null } });
  const previous = readFileSync(join(box.cwd, ".uberblick.json"));
  const barrier = pauseCreate(box, phase);
  const creating = runUbAsync(["workspace", "create", "Protected notes"], box, barrier.env);
  let uninstalled = false;
  const homebrew = {
    cliDir: "/opt/homebrew/Cellar/uberblick/0.4.11/libexec", installPayload: true,
    capture: () => ({ status: 0, stdout: "/opt/homebrew\n", stderr: "" }),
    run: async () => { uninstalled = true; return null; },
    isTerminal: false, confirm: async () => false,
  } satisfies UninstallHost;
  let completed: Run;
  try {
    await barrier.ready();
    expect(readFileSync(join(box.cwd, ".uberblick.json"))).toEqual(previous);
    const databases = readdirSync(join(box.dataHome, "uberblick")).filter(file => file.endsWith(".sqlite"));
    expect(databases).toHaveLength(1);
    const database = join(box.dataHome, "uberblick", databases[0]!);
    const id = databases[0]!.slice(0, -".sqlite".length);
    const removed = await runUbAsync(["workspace", "remove", id, "--yes"], box);
    expect(removed.status, removed.output).toBe(1);
    expect(removed.stderr).toContain("ub workspace create");
    expect(removed.stderr).not.toContain("ub open");
    const deleted = await runInProcess(["uninstall", "--yes", "--delete-data"], box, {}, { uninstallHost: homebrew });
    expect(deleted.status, deleted.output).toBe(1);
    expect(deleted.stderr).toContain("ub workspace create");
    expect(deleted.stderr).not.toContain("ub open");
    expect(uninstalled).toBe(false);
    expect(existsSync(database)).toBe(true);
    expect(existsSync(credentialsPath(box.env))).toBe(true);
    expect(readFileSync(join(box.cwd, ".uberblick.json"))).toEqual(previous);
    barrier.release();
    completed = await creating;
  } finally {
    barrier.release();
    await creating;
  }
  expect(completed.status, completed.output).toBe(0);
  await checkWorkspace(box, "Protected notes");
});

it.each([false, true])("still creates a workspace when an exposed credential file must be deleted: no starters %s", async noStarters => {
  const box = unboundSandbox({ credentials: { signingSecret: SECRET, hubLogins: {} }, credentialsMode: 0o644 });
  const path = credentialsPath(box.env);
  const before = readFileSync(path);
  const created = await runInProcess(["workspace", "create", "Offline notes", ...(noStarters ? ["--no-starters"] : [])], box);
  expect(created.status, created.output).toBe(0);
  expect(created.stderr).toContain("secret may have leaked");
  expect(created.stderr).toContain(`delete ${path}`);
  expect(created.stderr).toContain("next `ub open` makes a new secret");
  expect(created.stderr).toContain("restart running agents");
  expect(created.stderr).toContain("`ub auth login` again if the file held hub logins");
  expect(created.stderr).not.toContain("chmod");
  expect(created.output).not.toContain(SECRET);
  expect(readFileSync(path)).toEqual(before);
  expect(statSync(path).mode & 0o777).toBe(0o644);
  await checkWorkspace(box, "Offline notes", noStarters);
});

it.each([
  ["failure", false],
  ["failure", true],
  ["interruption", false],
  ["interruption", true],
] as const)(
  "keeps the prior binding after a seed %s and creates a fresh complete workspace on retry: no starters %s",
  async (kind, noStarters) => {
    const box = sandbox({ projectBinding: { workspaceId: PREVIOUS, hubUrl: null } });
    const previous = readFileSync(join(box.cwd, ".uberblick.json"));
    const preload = join(box.cwd, "stop-starter.mjs");
    writeFileSync(preload, `
import { createRequire, syncBuiltinESMExports } from "node:module";
const fs = createRequire(import.meta.url)("node:fs");
const readdir = fs.readdirSync;
fs.readdirSync = (path, ...args) => {
  if (String(path).endsWith("/templates")) {
    ${kind === "failure" ? 'throw new Error("starter read refused");' : 'process.kill(process.pid, "SIGKILL");'}
  }
  return readdir(path, ...args);
};
syncBuiltinESMExports();
`);
    const failed = runUb(["workspace", "create", "Interrupted notes", ...(noStarters ? ["--no-starters"] : [])], box, {
      NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`,
    });
    expect(failed.status).not.toBe(0);
    if (kind === "failure") expect(failed.stderr).toContain("Project binding unchanged");
    expect(readFileSync(join(box.cwd, ".uberblick.json"))).toEqual(previous);
    const partials = readdirSync(join(box.dataHome, "uberblick")).filter(file => file.endsWith(".sqlite"));
    expect(partials).toHaveLength(1);
    const partial = join(box.dataHome, "uberblick", partials[0]!);
    const partialBefore = readFileSync(partial);
    if (kind === "interruption") {
      expect(existsSync(initLockPath(box.env))).toBe(false);
    }
    const completed = await runInProcess(["workspace", "create", "Complete notes", ...(noStarters ? ["--no-starters"] : [])], box);
    expect(completed.status, completed.output).toBe(0);
    expect(defaultWorkspaceDatabasePath(binding(box).workspaceId, box.env)).not.toBe(partial);
    expect(readFileSync(partial)).toEqual(partialBefore);
    await checkWorkspace(box, "Complete notes", noStarters);
    if (kind === "interruption") {
      const removed = await runUbAsync(["workspace", "remove", partials[0]!.slice(0, -".sqlite".length), "--yes"], box);
      expect(removed.status, removed.output).toBe(0);
      expect(existsSync(partial)).toBe(false);
      expect(existsSync(`${partial}.creating-lock`)).toBe(false);
    }
  },
);

it.each(["failure", "interruption"] as const)("keeps the prior binding after a no-starters create %s before publication", async kind => {
  const box = sandbox({ projectBinding: { workspaceId: PREVIOUS, hubUrl: null } });
  const previous = readFileSync(join(box.cwd, ".uberblick.json"));
  const preload = join(box.cwd, "stop-binding.mjs");
  writeFileSync(preload, `
import { createRequire, syncBuiltinESMExports } from "node:module";
const fs = createRequire(import.meta.url)("node:fs");
const rename = fs.renameSync;
fs.renameSync = (from, to, ...args) => {
  if (String(to).endsWith("/.uberblick.json")) {
    ${kind === "failure" ? 'throw new Error("binding publication refused");' : 'process.kill(process.pid, "SIGKILL");'}
  }
  return rename(from, to, ...args);
};
syncBuiltinESMExports();
`);
  const failed = runUb(["workspace", "create", "Interrupted notes", "--no-starters"], box, {
    NODE_OPTIONS: `--import ${pathToFileURL(preload).href}`,
  });
  expect(failed.status).not.toBe(0);
  expect(failed.stdout).toBe("");
  if (kind === "failure") expect(failed.stderr).toContain("Project binding unchanged");
  expect(readFileSync(join(box.cwd, ".uberblick.json"))).toEqual(previous);
  if (kind === "interruption") rmSync(initLockPath(box.env));
  const completed = await runInProcess(["workspace", "create", "Complete notes", "--no-starters"], box);
  expect(completed.status, completed.output).toBe(0);
  await checkWorkspace(box, "Complete notes", true);
});
