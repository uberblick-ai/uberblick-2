/** The public status report answers whether this project's work reaches the hub. */

import { SYNC_PROTOCOL_VERSION } from "@uberblick/schema/protocol";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as mcpServer from "@uberblick/mcp-server";
import { defaultWorkspaceDatabasePath, resolveMcpConfig } from "@uberblick/mcp-server";
import { isTagCatalogSeeded, setWorkspaceName, settingsRoom } from "@uberblick/schema";
import { mkdirSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";
import type { Duplex } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { MirrorStore } from "../../mcp-server/src/store.js";
import type { StatusReport } from "../src/status.js";
import { readSyncStatus, renderStatus, shortStatusReport } from "../src/status.js";
import { fixture } from "./auth-fixtures.js";
import { runUb, DEAD_HUB_URL, removeTempDirs, sandbox, unboundSandbox } from "./helpers.js";
import { runInProcess } from "./in-process.js";
import { ensureWorkspaceBinding } from "@uberblick/mcp-server/workspace-registry";
import { cliVersion } from "../src/version.js";
import { ownListener } from "./teardown.js";

afterAll(removeTempDirs);

const WORKSPACE = "4d8e2f11-6a73-4c95-8b20-9e1f5c3a7d64";
const OTHER = "4d8e0000-1111-4222-8333-444455556666";
const HUB = "wss://hub.example.test/ws";
const ORIGIN = "https://hub.example.test";

function report(overrides: Partial<StatusReport> = {}): StatusReport {
  return {
    version: "1.2.3",
    hostedMcp: null,
    workspaceUuid: WORKSPACE,
    workspaceOrigin: "project config",
    binding: { workspaceId: WORKSPACE, hubUrl: HUB },
    projectConfig: "/project/.uberblick.json",
    account: { login: "bk-one", provider: "github" },
    databasePath: "/workspace/replica.sqlite",
    hub: { status: "connected", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION },
    unsyncedChanges: 0,
    lastSync: null,
    persistence: null,
    ...overrides,
  };
}

function row(text: string, name: string): string {
  return text.split("\n").find((line) => line.startsWith(`${name} `)) ?? "";
}

describe("the status replica reading", () => {
  it("reads a real replica without MCP assembly or engine side effects, then closes it", async () => {
    const box = sandbox();
    const config = resolveMcpConfig({ ...box.env, WORKSPACE_ID: WORKSPACE });
    const server = vi.spyOn(mcpServer, "createMcpServer");
    const engine = vi.spyOn(mcpServer, "createMcpEngine");
    const tool = vi.spyOn(McpServer.prototype, "registerTool");
    let store: MirrorStore | undefined;
    try {
      const status = await readSyncStatus(config, replicas => {
        store = replicas.store;
        expect(isTagCatalogSeeded(replicas.settings().doc)).toBe(false);
        expect(replicas.directory().awareness.getLocalState()).toMatchObject({
          client: "agent", session: config.sessionId,
        });
      });
      expect(status.hub.status).toBe("disabled");
      expect(status.rooms.map(({ room }) => room).sort()).toEqual([
        `${WORKSPACE}/_directory`, `${WORKSPACE}/_github_items`, `${WORKSPACE}/_settings`, `${WORKSPACE}/_sidebar`,
      ]);
      expect(server).not.toHaveBeenCalled();
      expect(engine).not.toHaveBeenCalled();
      expect(tool).not.toHaveBeenCalled();
      expect(store).toBeDefined();
      expect(() => store?.dataVersion()).toThrow();
    } finally {
      server.mockRestore();
      engine.mockRestore();
      tool.mockRestore();
    }
  });

  it("closes the real replica store when inspection fails", async () => {
    const box = sandbox();
    const config = resolveMcpConfig({ ...box.env, WORKSPACE_ID: WORKSPACE });
    const failure = new Error("inspection failed");
    let store: MirrorStore | undefined;
    await expect(readSyncStatus(config, replicas => {
      store = replicas.store;
      throw failure;
    })).rejects.toBe(failure);
    expect(store).toBeDefined();
    expect(() => store?.dataVersion()).toThrow();
  });
});

describe("the short status report", () => {
  it("shows a confirmed hosted URL after the hub in text and JSON", () => {
    const hostedMcp = `https://public.example.test/mcp/${WORKSPACE}`;
    const reading = report({ hostedMcp });
    expect(renderStatus(reading)).toContain(`hub         ${ORIGIN}\nhosted mcp  ${hostedMcp} (experimental)\nversion`);
    expect(shortStatusReport(reading).hostedMcp).toBe(hostedMcp);
    expect(shortStatusReport(reading).problems).toEqual([]);
    expect(row(renderStatus(report()), "hosted mcp")).toBe("");
  });

  it.each(["1.2.3", "1.2.2"])("shows connected hub release %s without adding a problem", hubVersion => {
    const reading = report({ hubVersion });
    expect(renderStatus(reading)).toContain(`hub         ${ORIGIN}\nversion     client 1.2.3, hub ${hubVersion}\n`);
    expect(shortStatusReport(reading).version).toEqual({ client: "1.2.3", hub: hubVersion });
    expect(shortStatusReport(reading).problems).toEqual([]);
  });

  it.each([
    { hub: { status: "hub-down", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION } },
    { hub: { status: "connecting", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION } },
    { hub: { status: "disabled", url: null, protocolVersion: SYNC_PROTOCOL_VERSION } },
    { hub: { status: "quarantined", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION } },
    { hub: { status: "update-required", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION, hubProtocolVersion: SYNC_PROTOCOL_VERSION + 1 } },
    { hub: { status: "auth-failed", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION, authRecovery: "sign-in-required" } },
    { hub: { status: "auth-failed", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION, authRecovery: "no-workspace-access" } },
    { hubTransportProblem: { reason: "unencrypted connection refused", fix: "use wss" } },
    { bindingProblem: { reason: "hub mismatch", fix: "restore the binding" } },
    { binding: { workspaceId: WORKSPACE, hubUrl: null }, bindingProblem: { reason: "hub mismatch", fix: "restore the binding" } },
  ] satisfies Partial<StatusReport>[])("withholds a supplied hub version for a failed or refused connection: %j", overrides => {
    const reading = report({ ...overrides, hubVersion: "1.2.3" });
    const short = shortStatusReport(reading);
    expect(short.connection?.state).not.toBe("connected");
    expect(short.version).toEqual({ client: "1.2.3", hub: null });
    expect(row(renderStatus(reading), "version")).toBe("version     client 1.2.3, hub unknown");
    expect(short.problems).toEqual(shortStatusReport(report(overrides)).problems);
  });

  it("withholds unsafe hub metadata at both public output boundaries", () => {
    const reading = report({ hubVersion: "1.2.3\nunsafe\u001b[31m" });
    expect(shortStatusReport(reading).version).toEqual({ client: "1.2.3", hub: null });
    expect(row(renderStatus(reading), "version")).toBe("version     client 1.2.3, hub unknown");
    expect(renderStatus(reading) + JSON.stringify(shortStatusReport(reading))).not.toContain("unsafe");
  });

  it("prints the hub example in its specified order with no internal diagnostics", () => {
    expect(renderStatus(report(), undefined, "Uberblick")).toBe(
      `workspace   Uberblick (${WORKSPACE})\n` +
      `hub         ${ORIGIN}\n` +
      "version     client 1.2.3, hub unknown\n" +
      "account     @bk-one (GitHub)\n" +
      "chosen by   project config in /project\n" +
      "stored in   /workspace/replica.sqlite\n" +
      "connection  connected\n" +
      "pending     none\n" +
      "last sync   never\n" +
      "problems    none\n",
    );
    expect(shortStatusReport(report(), "Uberblick")).toEqual({
      workspace: { id: WORKSPACE, name: "Uberblick" },
      hub: ORIGIN,
      hostedMcp: null,
      version: { client: "1.2.3", hub: null },
      account: { login: "bk-one", provider: "github" },
      chosenBy: { source: "project-config", path: "/project/.uberblick.json" },
      storedIn: "/workspace/replica.sqlite",
      connection: { state: "connected", cause: null, detail: null },
      pending: { count: 0 },
      lastSync: null,
      recentDevices: null,
      problems: [],
    });
  });

  it.each([0, 1, 4])("reports %d pending rooms as changes without internal diagnostics", (count) => {
    const reading = report({ unsyncedChanges: count });
    expect(row(renderStatus(reading), "pending")).toBe(count === 0
      ? "pending     none"
      : `pending     ${count} change${count === 1 ? "" : "s"} not yet on the hub`);
    expect(shortStatusReport(reading).pending).toEqual({ count });
    expect(renderStatus(reading)).not.toMatch(/rooms|local log|selection|recovery|failures|uuid/);
  });

  // A local workspace's zero pending count and null sync time come from collectSyncStatus.
  it("prints the local report", () => {
    const reading = report({
      binding: { workspaceId: WORKSPACE, hubUrl: null },
      hubVersion: "1.2.3",
      lastSync: null, unsyncedChanges: 0,
    });
    expect(renderStatus(reading, ORIGIN, "My Workspace")).toBe(
      `workspace   My Workspace (${WORKSPACE})\n` +
      "hub         local, this computer only\n" +
      "version     client 1.2.3\n" +
      "account     none needed for a local workspace\n" +
      "chosen by   project config in /project\n" +
      "stored in   /workspace/replica.sqlite\n" +
      "problems    none\n",
    );
    expect(shortStatusReport(reading, "My Workspace")).toEqual({
      workspace: { id: WORKSPACE, name: "My Workspace" },
      version: { client: "1.2.3", hub: null },
      hub: null, hostedMcp: null, account: null, connection: null, pending: { count: 0 }, lastSync: null, recentDevices: null, problems: [],
      chosenBy: { source: "project-config", path: "/project/.uberblick.json" },
      storedIn: "/workspace/replica.sqlite",
    });
  });

  it("names a local hub that did not prove the local secret, in text and JSON", () => {
    const hub = { status: "auth-failed", url: "ws://localhost:1234", protocolVersion: SYNC_PROTOCOL_VERSION,
      cause: "unverified", detail: "localhost:1234" } satisfies StatusReport["hub"];
    const reading = report({ binding: { workspaceId: WORKSPACE, hubUrl: null }, hub });
    const fix = "the program at localhost:1234 did not prove it holds this computer's local hub secret: " +
      "it may be another account's program, or an older `ub open` that needs a restart; " +
      "restart an older `ub open`, or stop that program. Nothing was sent to it";
    const short = shortStatusReport(reading);
    expect(short.problems).toEqual([{ name: "local-hub-unverified", fix }]);
    expect(short.connection).toBeNull();
    expect(renderStatus(reading)).toContain(
      "stored in   /workspace/replica.sqlite\n" +
      "problems    local hub did not prove this computer's secret\n" +
      `              → ${fix}\n`,
    );
    // Without a hub listening the local workspace stays healthy.
    const absent = report({ binding: { workspaceId: WORKSPACE, hubUrl: null },
      hub: { status: "hub-down", url: "ws://localhost:1234", protocolVersion: SYNC_PROTOCOL_VERSION, cause: "refused", detail: "ECONNREFUSED localhost:1234" } });
    expect(shortStatusReport(absent).problems).toEqual([]);
  });

  it.each([
    { name: "workspace-hub-mismatch", bindingProblem: { reason: "hub mismatch", fix: "restore the binding" } },
    { name: "refused hub", hub: { status: "auth-failed", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION } },
    { name: "insecure hub", hubTransportProblem: { reason: "unencrypted connection refused", fix: "use wss" } },
  ] satisfies (Partial<StatusReport> & { name: string })[])("keeps selection and storage before connection for $name", ({ name: _name, ...overrides }) => {
    const reading = report(overrides);
    expect(renderStatus(reading)).toContain(
      "account     @bk-one (GitHub)\n" +
      "chosen by   project config in /project\n" +
      "stored in   /workspace/replica.sqlite\n" +
      "connection  ",
    );
    expect(shortStatusReport(reading)).toMatchObject({
      chosenBy: { source: "project-config", path: "/project/.uberblick.json" },
      storedIn: "/workspace/replica.sqlite",
    });
  });

  it("clears recorded causes when the current connection is connected", () => {
    const reading = report({ hub: {
      status: "connected", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION,
      cause: "dns", detail: "ENOTFOUND hub.example.test",
    } });
    expect(shortStatusReport(reading).connection).toEqual({ state: "connected", cause: null, detail: null });
    expect(row(renderStatus(reading), "connection")).toBe("connection  connected");
  });

  it.each([
    ["dns", "ENOTFOUND hub.example.test", "DNS lookup failed for hub.example.test (ENOTFOUND)"],
    ["refused", "ECONNREFUSED 203.0.113.7:443", "refused by 203.0.113.7:443 (ECONNREFUSED)"],
    ["timeout", "1.5 203.0.113.7:443", "timed out after 1.5s connecting to 203.0.113.7:443"],
    ["tls", "ERR_TLS_CERT_ALTNAME_INVALID hub.example.test", "TLS certificate not valid for hub.example.test (ERR_TLS_CERT_ALTNAME_INVALID)"],
    ["http", "502 hub.example.test", "HTTP 502 from hub.example.test during WebSocket upgrade"],
    ["closed", "4401", "closed by the hub (code 4401)"],
  ] as const)("names the safe recorded %s cause in text and JSON", (cause, detail, phrase) => {
    const reading = report({ hub: {
      status: "hub-down", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION,
      cause, detail, reason: "untrusted hub reason must stay hidden",
    } });
    expect(row(renderStatus(reading), "connection")).toBe(`connection  ${phrase}`);
    expect(shortStatusReport(reading).connection).toEqual({ state: "failed", cause, detail });
    expect(shortStatusReport(reading).problems).toEqual([
      { name: "hub-unreachable", fix: expect.stringMatching(/network.*ub doctor for details$/) },
    ]);
    expect(renderStatus(reading)).toContain("problems    hub unreachable");
    expect(renderStatus(reading)).toMatch(/\n {14}→ .*ub doctor for details\n$/);
    expect(JSON.stringify(shortStatusReport(reading)) + renderStatus(reading)).not.toContain("untrusted hub reason");
  });

  it.each([
    { cause: "dns" as const, detail: "ENOTFOUND https://user:secret@hub.example.test?token=secret" },
    { cause: "closed" as const, detail: "4401 hub-supplied secret" },
    { cause: "tls" as const, detail: "certificate failed\nsecret" },
    { cause: "http" as const },
    { detail: "hub-supplied secret" },
  ])("rejects incomplete or unsafe recorded detail %j", (failure) => {
    const reading = report({ hub: {
      status: "hub-down", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION, ...failure,
    } });
    expect(shortStatusReport(reading).connection).toEqual({ state: "failed", cause: null, detail: null });
    expect(row(renderStatus(reading), "connection")).toBe("connection  hub does not answer");
    expect(JSON.stringify(shortStatusReport(reading)) + renderStatus(reading)).not.toContain("secret");
  });

  it("shows no answer yet while connecting without inventing a hub-unreachable problem", () => {
    const reading = report({ hub: { status: "connecting", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION } });
    expect(row(renderStatus(reading), "connection")).toBe("connection  no answer yet");
    expect(shortStatusReport(reading).connection).toEqual({ state: "failed", cause: null, detail: null });
    expect(shortStatusReport(reading).problems).toEqual([]);
  });

  it.each([
    [SYNC_PROTOCOL_VERSION + 1, "refused: the hub needs a newer Uberblick", "ub update"],
    [SYNC_PROTOCOL_VERSION - 1, "refused: the hub runs an older Uberblick", `ask whoever runs ${ORIGIN} to update the hub`],
  ])("explains protocol refusal from hub version %d", (hubProtocolVersion, phrase, fix) => {
    const reading = report({ hub: {
      status: "update-required", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION, hubProtocolVersion,
    } });
    expect(row(renderStatus(reading), "connection")).toBe(`connection  ${phrase}`);
    expect(row(renderStatus(reading), "problems")).toBe("problems    update required");
    expect(shortStatusReport(reading).connection).toEqual({ state: "refused", cause: null, detail: null });
    expect(shortStatusReport(reading).problems).toEqual([{ name: "update-required", fix }]);
  });

  it("moves the sign-in fix to problems and preserves a recorded hub close", () => {
    const reading = report({ account: null, hub: {
      status: "auth-failed", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION,
      authRecovery: "sign-in-required", cause: "closed", detail: "4401",
    } });
    const text = renderStatus(reading, ORIGIN);
    expect(row(text, "account")).toBe(`account     not signed in to ${ORIGIN}`);
    expect(row(text, "connection")).toBe("connection  closed by the hub (code 4401)");
    expect(row(text, "problems")).toBe("problems    not signed in");
    expect(text).toContain(`\n              → ub auth login ${ORIGIN}\n`);
    expect(shortStatusReport(reading).connection).toEqual({ state: "refused", cause: "closed", detail: "4401" });
    expect(shortStatusReport(reading).problems).toEqual([{ name: "not-signed-in", fix: `ub auth login ${ORIGIN}` }]);
  });

  it.each([
    ["bk-one", "ask a workspace admin to run: ub workspace member add bk-one"],
    ["a; echo secret", "ask a workspace admin for access"],
    ["-invalid", "ask a workspace admin for access"],
    [null, "ask a workspace admin for access"],
  ])("offers a safe workspace-access fix for account %s", (login, fix) => {
    const reading = report({
      account: login === null ? null : { login, provider: "github" },
      hub: { status: "auth-failed", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION,
        authRecovery: "no-workspace-access" },
    });
    expect(row(renderStatus(reading), "connection")).toBe("connection  refused");
    expect(shortStatusReport(reading).problems).toEqual([{ name: "no-workspace-access", fix }]);
  });

  it("quotes and escapes invalid stored handles without adding terminal controls or lines", () => {
    const login = 'synthetic"\\user\n\u001b\u007f\u0085\u009b';
    const text = renderStatus(report({ account: { login, provider: "github" } }));
    expect(row(text, "account")).toBe('account     @"synthetic\\"\\\\user\\n\\u001b\\u007f\\u0085\\u009b" (GitHub)');
    expect(text.split("\n")).toHaveLength(renderStatus(report()).split("\n").length);
  });

  it.each(["credential-store", "renewal-unavailable", undefined] as const)(
    "gives other refusals a stable problem name and doctor's fix: %s",
    (authRecovery) => {
      const reading = report({ hub: {
        status: "auth-failed", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION,
        ...(authRecovery === undefined ? {} : { authRecovery }), reason: "hub-supplied reason",
      } });
      const result = shortStatusReport(reading);
      expect(result.connection).toEqual({ state: "refused", cause: null, detail: null });
      expect(result.problems).toHaveLength(1);
      expect(result.problems[0]).toEqual({ name: expect.stringMatching(/^[a-z]+(?:-[a-z]+)+$/), fix: "ub doctor for details" });
      expect(JSON.stringify(result) + renderStatus(reading)).not.toContain("hub-supplied reason");
    },
  );

  it("makes a hub binding with sync disabled a diagnostic problem", () => {
    const reading = report({ hub: { status: "disabled", url: null, protocolVersion: SYNC_PROTOCOL_VERSION } });
    expect(shortStatusReport(reading).connection).toEqual({ state: "failed", cause: null, detail: null });
    expect(shortStatusReport(reading).problems).toEqual([
      { name: expect.stringMatching(/^[a-z]+(?:-[a-z]+)+$/), fix: "ub doctor for details" },
    ]);
  });

  it.each([HUB, null])("reports a persistence failure once despite quarantine for hub %s", (hubUrl) => {
    const reading = report({ binding: { workspaceId: WORKSPACE, hubUrl },
      hub: { status: "quarantined", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION },
      persistence: { room: `${WORKSPACE}/refused-room`, message: "disk is full: secret" },
    });
    expect(shortStatusReport(reading).problems).toEqual([
      { name: "persistence-failed", fix: "ub doctor for details" },
    ]);
    expect(renderStatus(reading)).toContain("              → ub doctor for details\n");
    expect(JSON.stringify(shortStatusReport(reading)) + renderStatus(reading)).not.toContain("refused-room");
    expect(JSON.stringify(shortStatusReport(reading)) + renderStatus(reading)).not.toContain("secret");
  });

  it("reports quarantine as persistence failed even without a recorded persistence error", () => {
    const reading = report({ hub: { status: "quarantined", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION } });
    expect(shortStatusReport(reading).connection).toEqual({ state: "failed", cause: null, detail: null });
    expect(shortStatusReport(reading).problems).toEqual([{ name: "persistence-failed", fix: "ub doctor for details" }]);
  });

  it("keeps independent persistence and connection problems with a fix under each", () => {
    const reading = report({ hub: { status: "hub-down", url: HUB, protocolVersion: SYNC_PROTOCOL_VERSION },
      persistence: { room: `${WORKSPACE}/refused-room`, message: "disk is full" },
    });
    expect(shortStatusReport(reading).problems.map(({ name }) => name).sort()).toEqual(["hub-unreachable", "persistence-failed"]);
    expect(renderStatus(reading).match(/\n {14}→ /g)).toHaveLength(2);
  });
});

describe("the last hub sync in ub status", () => {
  it.each([
    [-1_000, "just now"], [0, "just now"], [4_999, "just now"], [5_000, "5 seconds ago"],
    [12_999, "12 seconds ago"], [59_999, "59 seconds ago"], [60_000, "1 minute ago"],
    [119_999, "1 minute ago"], [120_000, "2 minutes ago"], [3_599_999, "59 minutes ago"],
    [3_600_000, "1 hour ago"], [10_800_000, "3 hours ago"], [86_399_999, "23 hours ago"],
    [86_400_000, "1 day ago"], [172_800_000, "2 days ago"],
  ])("renders a last sync %d ms ago as %s", (age, expected) => {
    const lastSync = "2026-10-05T19:58:12Z";
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(lastSync) + age);
    try {
      const reading = report({ lastSync });
      expect(row(renderStatus(reading), "last sync")).toBe(`last sync   ${expected}`);
      expect(shortStatusReport(reading).lastSync).toBe(lastSync);
    } finally { clock.mockRestore(); }
  });

  it("keeps a stored acknowledgement time visible while the hub is unavailable", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: DEAD_HUB_URL },
      credentials: { signingSecret: "last-sync-status-test-secret" },
    });
    const initial = await runInProcess(["status", "--json"], box);
    expect(initial.status, initial.stderr).toBe(0);
    expect(JSON.parse(initial.stdout).lastSync).toBeNull();
    const timestamp = Math.floor((Date.now() - 3 * 3_600_000 - 30_000) / 1_000) * 1_000;
    const database = new DatabaseSync(defaultWorkspaceDatabasePath(WORKSPACE, box.env));
    try { database.prepare("INSERT INTO meta (key, value) VALUES ('last_sync_at', ?)").run(String(timestamp)); }
    finally { database.close(); }
    const json = await runInProcess(["status", "--json"], box);
    expect(json.status, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout).lastSync).toBe(new Date(timestamp).toISOString().replace(".000Z", "Z"));
    expect(row((await runInProcess(["status"], box)).stdout, "last sync")).toBe("last sync   3 hours ago");
  });
});

describe("the real project's short report", () => {
  it("starts hosted discovery within the existing sync wait", async () => {
    let syncSocket: Duplex | undefined;
    let answer: (() => void) | undefined;
    let metadataDuringSync = false;
    const hostedMcp = `https://public.example.test/mcp/${WORKSPACE}`;
    const server = createServer((_request, response) => {
      answer = () => {
        metadataDuringSync = syncSocket !== undefined && !syncSocket.destroyed;
        response.end(JSON.stringify({ resource: hostedMcp }));
      };
      if (syncSocket !== undefined) answer();
    });
    const close = ownListener(server);
    server.on("upgrade", (_request, socket) => {
      syncSocket = socket;
      answer?.();
    });
    try {
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (address === null || typeof address === "string") throw new Error("missing test listener");
      const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: `ws://127.0.0.1:${address.port}` },
        credentials: { signingSecret: "hosted-parallel-status-secret" },
      });
      const run = await runInProcess(["status", "--json"], box, { UB_TEST_MAX_WAIT_MS: "400.5" });
      expect(run.status, run.stderr).toBe(0);
      expect(JSON.parse(run.stdout).hostedMcp).toBe(hostedMcp);
      expect(metadataDuringSync).toBe(true);
    } finally { await close(); }
  });

  it("discovers the public hosted URL without credentials and keeps existing connection problems", async () => {
    const box = sandbox({ projectBinding: { workspaceId: `notes-${WORKSPACE}`, hubUrl: DEAD_HUB_URL },
      credentials: { signingSecret: "hosted-status-test-secret" },
    });
    const hostedMcp = `https://public.example.test/mcp/${WORKSPACE}`;
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ resource: hostedMcp }));
    try {
      const json = await runInProcess(["status", "--json"], box);
      expect(json.status, json.stderr).toBe(0);
      expect(JSON.parse(json.stdout)).toMatchObject({ hostedMcp,
        problems: [{ name: "hub-unreachable" }], connection: { state: "failed" } });
      const text = await runInProcess(["status"], box);
      expect(text.status, text.stderr).toBe(0);
      expect(row(text.stdout, "hosted mcp")).toBe(`hosted mcp  ${hostedMcp} (experimental)`);
      expect(fetch).toHaveBeenCalledTimes(2);
      for (const [url, init] of fetch.mock.calls) {
        expect(String(url)).toBe(`http://127.0.0.1:1/.well-known/oauth-protected-resource/mcp/${WORKSPACE}`);
        expect(new Headers(init?.headers).get("authorization")).toBeNull();
        expect(init).toMatchObject({ redirect: "error", cache: "no-store", signal: expect.any(AbortSignal) });
      }
    } finally { fetch.mockRestore(); }
  });

  it("leaves unavailable hosted access null without an extra problem or exit failure", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: DEAD_HUB_URL } });
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unavailable metadata"));
    try {
      const run = await runInProcess(["status", "--json"], box);
      expect(run.status, run.stderr).toBe(0);
      expect(JSON.parse(run.stdout)).toMatchObject({ hostedMcp: null, problems: [{ name: "sync-disabled" }] });
      expect(row((await runInProcess(["status"], box)).stdout, "hosted mcp")).toBe("");
      expect(run.output).not.toContain("unavailable metadata");
    } finally { fetch.mockRestore(); }
  });

  it("reads no hosted metadata for local or mismatched bindings", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: null } });
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      const local = await runInProcess(["status", "--json"], box);
      expect(JSON.parse(local.stdout).hostedMcp).toBeNull();
      const mismatched = await runInProcess(["status", "--json"], box,
        { UB_WORKSPACE_ID: WORKSPACE, UB_HUB_URL: DEAD_HUB_URL });
      expect(JSON.parse(mismatched.stdout)).toMatchObject({ hostedMcp: null,
        problems: [{ name: "workspace-hub-mismatch" }] });
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it.each([false, true])("reports the secure fix for a retained cleartext binding (stored login=%s)", async stored => {
    const hubUrl = "ws://0.0.0.0:1234/proxy/ws";
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl },
      ...(stored ? { credentials: { hubLogins: { "http://0.0.0.0:1234": fixture([WORKSPACE]) } } } : {}),
    });
    const path = join(box.cwd, ".uberblick.json");
    const before = readFileSync(path, "utf8");
    const fetch = vi.spyOn(globalThis, "fetch");
    try {
      const run = await runInProcess(["status", "--json"], box, { UB_INSECURE_HUBS: "another-hub:1234" });
      expect(run.status, run.stderr).toBe(0);
      expect(JSON.parse(run.stdout)).toMatchObject({
        hub: "http://0.0.0.0:1234", connection: { state: "refused", cause: null, detail: null },
        problems: [{ name: "insecure-hub", fix: "use wss://0.0.0.0:1234/proxy/ws" }],
      });
      const text = await runInProcess(["status"], box, { UB_INSECURE_HUBS: "another-hub:1234" });
      expect(text.stdout).toContain("unencrypted connection");
      expect(text.stdout).toContain("use wss://0.0.0.0:1234/proxy/ws");
      expect(fetch).not.toHaveBeenCalled();
      expect(readFileSync(path, "utf8")).toBe(before);
    } finally { fetch.mockRestore(); }
  });

  it.each([false, true])("prints only the stderr hint with no binding (json=%s)", async (json) => {
    const box = unboundSandbox();
    const run = await runInProcess(json ? ["status", "--json"] : ["status"], box);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("no .uberblick.json here or in any parent directory\n  → ub workspace create <name>, or ub workspace use <link|id>\n");
    expect(existsSync(defaultWorkspaceDatabasePath(WORKSPACE, box.env))).toBe(false);
  });

  it("does not borrow the legacy machine default without a project binding", async () => {
    const box = unboundSandbox({ userConfig: { workspace: WORKSPACE, hubUrl: HUB } });
    const run = await runInProcess(["status", "--json"], box);
    expect(run.status).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("no .uberblick.json here or in any parent directory\n  → ub workspace create <name>, or ub workspace use <link|id>\n");
    expect(existsSync(defaultWorkspaceDatabasePath(WORKSPACE, box.env))).toBe(false);
  });

  it("returns usage errors as exit 2 before opening a replica", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: null } });
    const run = await runInProcess(["status", "--unknown"], box);
    expect(run.status).toBe(2);
    expect(run.stdout).toBe("");
    expect(existsSync(defaultWorkspaceDatabasePath(WORKSPACE, box.env))).toBe(false);
  });

  it.each([
    "wss://user:url-secret@hub.example.test/ws",
    "wss://hub.example.test/ws?token=url-secret",
    "wss://hub.example.test/ws#url-secret",
  ])("rejects invalid hub URL secrets without exposing them: %s", async (hubUrl) => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl } });
    const run = runUb(["status", "--json"], box);
    expect(run.status).not.toBe(0);
    expect(run.stdout).toBe("");
    expect(run.output).not.toContain("url-secret");
  });

  it("reports the binding file and replica from nested directories", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: null } });
    const nested = join(box.cwd, "src", "nested");
    mkdirSync(nested, { recursive: true });
    const run = await runInProcess(["status", "--json"], { ...box, cwd: nested });
    expect(run.status).toBe(0);
    expect(JSON.parse(run.stdout)).toEqual({ workspace: { id: WORKSPACE, name: null },
      version: { client: cliVersion(), hub: null },
      hub: null, hostedMcp: null, account: null, connection: null, pending: { count: 0 }, lastSync: null, recentDevices: null, problems: [],
      chosenBy: { source: "project-config", path: join(box.cwd, ".uberblick.json") },
      storedIn: defaultWorkspaceDatabasePath(WORKSPACE, box.env),
    });
    expect((await runInProcess(["status"], { ...box, cwd: nested })).stdout).toBe(
      `workspace   ${WORKSPACE}\nhub         local, this computer only\nversion     client ${cliVersion()}\naccount     none needed for a local workspace\n` +
      `chosen by   project config in ${box.cwd}\nstored in   ${defaultWorkspaceDatabasePath(WORKSPACE, box.env)}\nproblems    none\n`,
    );
  });

  it("shows a complete environment override instead of merging it with the project binding", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: HUB } });
    const env = { UB_WORKSPACE_ID: OTHER, UB_HUB_URL: "local" };
    const text = await runInProcess(["status"], box, env);
    expect(text.status, text.output).toBe(0);
    expect(text.stderr).toBe("");
    expect(row(text.stdout, "workspace")).toBe(`workspace   ${OTHER}`);
    expect(row(text.stdout, "hub")).toBe("hub         local, this computer only");
    expect(row(text.stdout, "chosen by")).toBe("chosen by   environment");
    const json = await runInProcess(["status", "--json"], box, env);
    expect(JSON.parse(json.stdout)).toMatchObject({
      workspace: { id: OTHER }, hub: null,
      chosenBy: { source: "environment", path: null },
      storedIn: defaultWorkspaceDatabasePath(OTHER, box.env),
    });
  });

  it("identifies a decorated, unnamed workspace by its bare UUID and canonical replica", async () => {
    const box = sandbox({ projectBinding: { workspaceId: `notes-${WORKSPACE}`, hubUrl: null } });
    const text = await runInProcess(["status"], box);
    expect(text.status, text.output).toBe(0);
    expect(row(text.stdout, "workspace")).toBe(`workspace   ${WORKSPACE}`);
    const json = await runInProcess(["status", "--json"], box);
    expect(JSON.parse(json.stdout)).toMatchObject({
      workspace: { id: WORKSPACE, name: null }, storedIn: defaultWorkspaceDatabasePath(WORKSPACE, box.env),
    });
  });

  it("resolves a relative custom replica path against the working directory", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: null } });
    const env = { UBERBLICK_DB: "custom.sqlite" };
    const text = await runInProcess(["status"], box, env);
    expect(row(text.stdout, "stored in")).toBe(`stored in   ${join(box.cwd, "custom.sqlite")}`);
    const json = await runInProcess(["status", "--json"], box, env);
    expect(JSON.parse(json.stdout).storedIn).toBe(join(box.cwd, "custom.sqlite"));
  });

  it.each([DEAD_HUB_URL, null])("reads the local name and counts reserved pending rooms only for a hub %s", async (hubUrl) => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl },
      credentials: { signingSecret: "pending-status-test-secret" },
    });
    await ensureWorkspaceBinding({ workspaceId: WORKSPACE, hubUrl }, box.env);
    const store = new MirrorStore(defaultWorkspaceDatabasePath(WORKSPACE, box.env), WORKSPACE);
    const settings = new Y.Doc();
    try {
      setWorkspaceName(settings, "Stored name");
      store.appendUpdate(settingsRoom(WORKSPACE), Y.encodeStateAsUpdate(settings), "local");
    } finally { settings.destroy(); store.close(); }
    const database = new DatabaseSync(defaultWorkspaceDatabasePath(WORKSPACE, box.env));
    try {
      for (const room of ["_directory", "_sidebar", "a-document"]) {
        database.prepare("INSERT INTO pending_rooms (room, seq) VALUES (?, ?)").run(`${WORKSPACE}/${room}`, 1);
      }
      database.prepare("INSERT INTO meta (key, value) VALUES ('last_sync_at', ?)").run("1791226692000");
    } finally { database.close(); }
    const json = await runInProcess(["status", "--json"], box);
    expect(json.status, json.stderr).toBe(0);
    const reading = JSON.parse(json.stdout);
    expect(Object.keys(reading).sort()).toEqual(["account", "chosenBy", "connection", "hostedMcp", "hub", "lastSync", "pending", "problems", "recentDevices", "storedIn", "version", "workspace"]);
    expect(reading.workspace).toEqual({ id: WORKSPACE, name: "Stored name" });
    expect(reading.pending).toEqual({ count: hubUrl === null ? 0 : 4 });
    const text = await runInProcess(["status"], box);
    expect(text.status, text.stderr).toBe(0);
    expect(row(text.stdout, "workspace")).toBe(`workspace   Stored name (${WORKSPACE})`);
    if (hubUrl === null) {
      expect(reading.lastSync).toBeNull();
      expect(text.stdout.trim().split("\n")).toHaveLength(7);
    } else {
      expect(row(text.stdout, "pending")).toBe("pending     4 changes not yet on the hub");
      expect(reading.connection.state).toBe("failed");
      expect(reading.problems.map((problem: { name: string }) => problem.name)).toEqual(["hub-unreachable"]);
    }
  });
});

describe("the locally stored account in ub status", () => {
  it.each(["previous-user", 'synthetic"\\user\n\u001b\u007f\u009b'])(
    "carries the stored login %j in JSON while the hub is unavailable",
    async (username) => {
      const login = fixture([WORKSPACE]);
      login.identity.githubUsername = username;
      const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: DEAD_HUB_URL },
        credentials: { hubLogins: { "http://127.0.0.1:1": login } },
      });
      const json = await runInProcess(["status", "--json"], box);
      expect(json.status, json.stderr).toBe(0);
      expect(JSON.parse(json.stdout).account).toEqual({ login: username, provider: "github" });
      const text = await runInProcess(["status"], box);
      const auth = await runInProcess(["auth", "status"], box);
      expect(auth.status).toBe(1);
      const displayed = row(auth.stdout, "stored account").replace(/^stored account\s+/, "").replace(/ \(github\)$/, "");
      expect(text.stdout).toContain(`hub         http://127.0.0.1:1\nversion     client ${cliVersion()}, hub unknown\naccount     @${displayed} (GitHub)\n`);
      expect(json.output + text.output).not.toContain(login.credential.key);
    },
  );

  it.each([
    { name: "missing", files: {} },
    { name: "another hub", files: { credentials: { hubLogins: { "https://other.example.test": fixture() } } } },
    { name: "unreadable store", files: { raw: { credentials: "{" } } },
    { name: "unreadable hub login", files: { credentials: { hubLogins: { "https://hub.example.test": {} } } } },
    { name: "refused store", files: { credentials: { hubLogins: { "https://hub.example.test": fixture() } }, credentialsMode: 0o644 } },
  ])("reports no stored account for a $name", async ({ files }) => {
    const endpoint = "wss://Hub.Example.Test:443/ws";
    const box = sandbox({ ...files, projectBinding: { workspaceId: WORKSPACE, hubUrl: endpoint } });
    const json = await runInProcess(["status", "--json"], box);
    expect(json.status, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout).account).toBeNull();
    const text = await runInProcess(["status"], box);
    expect(text.status, text.stderr).toBe(0);
    expect(text.stdout).toContain(`hub         ${ORIGIN}\nversion     client ${cliVersion()}, hub unknown\naccount     not signed in to ${ORIGIN}\n`);
    expect(text.stdout).not.toContain("previous-user");
  });

  it("preserves HTTP in the account origin when no device login is stored", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: DEAD_HUB_URL },
      userConfig: { hubAdmissions: { [DEAD_HUB_URL]: "device" } },
    });
    const text = await runInProcess(["status"], box);
    expect(text.status, text.stderr).toBe(0);
    expect(row(text.stdout, "account")).toBe("account     not signed in to http://127.0.0.1:1");
  });

  it("reports no account needed locally even with a stored login for the fallback hub", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: null },
      credentials: { hubLogins: { "http://localhost:1234": fixture([WORKSPACE]) } },
    });
    expect(JSON.parse((await runInProcess(["status", "--json"], box)).stdout).account).toBeNull();
    expect(row((await runInProcess(["status"], box)).stdout, "account")).toBe("account     none needed for a local workspace");
  });

  it("omits the account row for local signing-secret admission to a hub", async () => {
    const box = sandbox({ projectBinding: { workspaceId: WORKSPACE, hubUrl: DEAD_HUB_URL },
      credentials: { signingSecret: "local-status-test-secret" },
    });
    const json = await runInProcess(["status", "--json"], box);
    expect(json.status, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout).account).toBeNull();
    const text = await runInProcess(["status"], box);
    expect(row(text.stdout, "account")).toBe("");
    expect(json.output + text.output).not.toContain("local-status-test-secret");
  });
});
