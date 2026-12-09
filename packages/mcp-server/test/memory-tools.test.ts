import { randomUUID } from "node:crypto";
import { createTeamHub } from "@uberblick/hub/team";
import { issueCredential } from "@uberblick/hub/test-device-credentials";
import { getBlocks, getMeta, isDirectoryEntryArchived, memoryContent, setMemoryReview } from "@uberblick/schema";
import { afterEach, expect, it, vi } from "vitest";
import type { McpConfig } from "../src/config.js";
import { writeHubLogin } from "../src/auth-store.js";
import { acquireInitLock } from "../src/init-lock.js";
import { rememberWorkspaceBindings } from "../src/workspace-registry.js";
import { cleanupTestResources, hubUrl, LIVE_HUB_SETTLE, startServer, tempDir, testConfig, waitUntil, WORKSPACE, type Rig } from "./helpers.js";

const clients: Array<() => unknown> = [];
const hubs: Array<() => unknown> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupTestResources({ clients: clients.splice(0), hubs: hubs.splice(0) });
});

async function server(config = testConfig(), name = "memory-writer"): Promise<Rig> {
  const rig = await startServer(config, undefined, { name, version: "0.0.0" });
  clients.push(() => rig.close());
  return rig;
}

function memory(operation_id: string, fields: Record<string, unknown> = {}) {
  return { operation_id, title: "Aster guidance", description: "Narrow seasonal observation", text: "Initial retained text",
    runtime: "codex", os: "linux", session: "headless", ...fields };
}

function barrier() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function settled(rig: Rig): Promise<void> {
  expect(await rig.instance.replicas.waitForSettled()).toMatchObject({ caughtUp: true });
}

async function targetOperations(rig: Rig, prefix: string) {
  const source = { reference: "uberblick-ai/uberblick-2#2749", run: `${prefix}-writer` };
  const create = memory(`${prefix}-create`, { source });
  const created = await rig.ok("save_memory", create);
  const replace = { ...created.memory, operation_id: `${prefix}-replace`, title: "Changed aster guidance", text: "Replacement retained text", source };
  const replaced = await rig.ok("save_memory", replace);
  const confirm = { uuid: created.memory.uuid, version: replaced.memory.version, confirm: true, operation_id: `${prefix}-confirm`, source: { run: `${prefix}-confirmer` } };
  const confirmed = await rig.ok("save_memory", confirm);
  const archive = { uuid: created.memory.uuid, operation_id: `${prefix}-archive`, source: { run: `${prefix}-archiver` } };
  const archived = await rig.ok("archive_memory", archive);
  return { uuid: created.memory.uuid, calls: [
    ["save_memory", create, created], ["save_memory", replace, replaced], ["save_memory", confirm, confirmed], ["archive_memory", archive, archived],
  ] as const };
}

async function lookalikeOperations(rig: Rig, prefix: string) {
  const lookalike = await rig.ok("save_memory", memory(`${prefix}-lookalike`, {
    title: "Seahorse visibility", description: "Transient duplicate explanation", text: "A transient body to purge",
  }));
  const input = memory(`${prefix}-survivor`, {
    title: "Seahorse lookup", description: "Durable discovery advice", text: "Keep the surviving observation",
  });
  const result = await rig.ok("save_memory", input);
  expect(result.similar_memories).toContainEqual(expect.objectContaining({ uuid: lookalike.memory.uuid }));
  return { lookalike: lookalike.memory, input, result };
}

function contentPurged(rig: Rig, ids: string[], uuid: string): void {
  for (const id of ids) {
    expect(rig.instance.store.memoryOperation(id)).toEqual({
      inputHash: expect.stringMatching(/^[a-f0-9]{64}$/), uuid, deleted: true, result: null,
    });
  }
}

it("replays committed operations after restart and purges local deletion content without recreating it on later retries", async () => {
  const config = testConfig();
  let rig = await server(config);
  const target = await targetOperations(rig, "local");
  const similar = await lookalikeOperations(rig, "local");
  await rig.close();
  rig = await server(config);
  expect(await rig.ok("get_doc", { uuid: target.uuid })).toMatchObject({
    runtime: "codex", os: "linux", session: "headless",
    source: { reference: "uberblick-ai/uberblick-2#2749", run: "local-writer" },
    confirmation: { source: { run: "local-confirmer" } }, archiveSource: { run: "local-archiver" },
  });
  const beforeReplay = rig.instance.store.logSize();
  for (const [tool, input, result] of target.calls) expect(await rig.ok(tool, input)).toEqual(result);
  expect(await rig.ok("save_memory", similar.input)).toEqual(similar.result);
  expect(rig.instance.store.logSize()).toBe(beforeReplay);
  expect(await rig.call("save_memory", { ...target.calls[0][1], text: "Different retry" }))
    .toMatchObject({ isError: true, payload: { error: "operation_id_conflict", applied: false } });

  await rig.ok("delete_doc", { uuid: target.uuid });
  await rig.ok("archive_memory", { operation_id: "local-lookalike-archive", uuid: similar.lookalike.uuid });
  await rig.ok("delete_doc", { uuid: similar.lookalike.uuid });
  const targetIds = target.calls.map(([, input]) => input.operation_id);
  contentPurged(rig, targetIds, target.uuid);
  contentPurged(rig, ["local-lookalike", "local-lookalike-archive"], similar.lookalike.uuid);
  await rig.close();

  rig = await server(config);
  const beforeDeletedReplay = rig.instance.store.logSize();
  for (const [tool, input] of target.calls) {
    expect(await rig.call(tool, input)).toMatchObject({ isError: true, payload: { error: "doc_deleted", applied: false } });
  }
  expect(await rig.call("save_memory", { ...target.calls[0][1], text: "Changed deleted retry" }))
    .toMatchObject({ isError: true, payload: { error: "doc_deleted", applied: false } });
  const replayed = await rig.ok("save_memory", similar.input);
  expect(replayed).toEqual({ ...similar.result, similar_memories: similar.result.similar_memories.filter((row: { uuid: string }) => row.uuid !== similar.lookalike.uuid) });
  expect(JSON.stringify(rig.instance.store.memoryOperation(similar.input.operation_id))).not.toContain(similar.lookalike.title);
  contentPurged(rig, targetIds, target.uuid);
  expect(rig.instance.store.logSize()).toBe(beforeDeletedReplay);
  expect((await rig.ok("get_memories")).memories.map((row: { uuid: string }) => row.uuid)).toEqual([similar.result.memory.uuid]);
});

async function historyWorkspace() {
  const hub = await createTeamHub({ address: "127.0.0.1", port: 0, databasePath: ":memory:",
    github: { clientId: "Iv1.0123456789abcdef" }, log() {},
  }, { deviceCredentials: true });
  hubs.push(() => hub.stop());
  const principal = hub.principals!.identify("12345", "memory-author");
  hub.memberships!.grant({ workspaceId: WORKSPACE, principalId: principal.id, role: "admin" });
  const issued = issueCredential(hub.credentials!, { principalId: principal.id, deviceId: randomUUID(), workspaces: [WORKSPACE] });
  const root = tempDir();
  const env = { XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, HOME: root };
  const endpoint = hubUrl(hub.port);
  const lock = await acquireInitLock(env);
  try { rememberWorkspaceBindings([{ workspaceId: WORKSPACE, hubUrl: endpoint }], env, WORKSPACE); }
  finally { lock.release(); }
  const { replacedAt: _replacedAt, ...record } = issued.record;
  await writeHubLogin(`http://127.0.0.1:${hub.port}`, {
    identity: principal, credential: { record, key: Buffer.from(issued.keyBytes).toString("base64url") },
  }, env);
  const config = (): McpConfig => ({ ...testConfig({ hubUrl: endpoint, ...LIVE_HUB_SETTLE }), deviceLogin: { env } });
  return { config };
}

it("retains replaced title and text in hub history, then purges peer-deleted operation results and look-alikes across restart", async () => {
  const { config } = await historyWorkspace();
  const local = config();
  let writer = await server(local);
  const peer = await server(config(), "memory-peer");
  const create = memory("peer-create");
  const created = await writer.ok("save_memory", create);
  const reviewedDoc = writer.instance.replicas.replica(created.memory.uuid).doc;
  setMemoryReview(reviewedDoc, {
    reviewedBy: "Memory reviewer", reviewedAt: Date.now(), reviewedWhere: "web", version: created.memory.version,
    content: memoryContent(reviewedDoc, created.memory.uuid),
  });
  const similar = await lookalikeOperations(writer, "peer");
  await settled(writer);
  await waitUntil("the peer to discover the three live memories", async () => {
    const seen = new Set((await peer.ok("get_memories")).memories.map((row: { uuid: string }) => row.uuid));
    return [created.memory.uuid, similar.lookalike.uuid, similar.result.memory.uuid].every(uuid => seen.has(uuid));
  });
  await waitUntil("the peer's target memory room to hydrate after directory discovery", () =>
    peer.instance.replicas.hydrated(created.memory.uuid));
  const firstRead = await peer.ok("get_doc", { uuid: created.memory.uuid });
  expect(firstRead).toMatchObject({ runtime: "codex", os: "linux", session: "headless", reviewState: "reviewed", review: { reviewedBy: "Memory reviewer" } });
  const peerChange = { ...created.memory, version: firstRead.version, operation_id: "peer-intervention", title: "Peer changed aster", text: "Peer replacement text" };
  await peer.ok("save_memory", peerChange);
  await settled(peer);
  await waitUntil("the writer to receive the peer's replacement title and text", () => {
    const doc = writer.instance.replicas.replica(created.memory.uuid).doc;
    return getMeta(doc).title === peerChange.title && getBlocks(doc).some(block => block.text === peerChange.text);
  });
  const current = await writer.ok("get_doc", { uuid: created.memory.uuid });
  expect(current).toMatchObject({ reviewState: "changed-since-review", review: firstRead.review });
  const replace = { ...created.memory, version: current.version, operation_id: "peer-replace", title: "Final aster guidance", text: "Writer replacement text" };
  await writer.ok("save_memory", replace);
  await settled(writer);
  const history = await writer.ok("list_revisions", { uuid: created.memory.uuid, refresh: true });
  const revisions = await Promise.all(history.revisions.map((revision: { id: string }) =>
    writer.ok("get_revision", { uuid: created.memory.uuid, revision: revision.id })));
  expect(revisions).toContainEqual(expect.objectContaining({ title: create.title, blocks: [expect.objectContaining({ text: create.text })] }));
  const initial = history.revisions[revisions.findIndex((revision: { title: string }) => revision.title === create.title)];
  await writer.ok("restore_revision", { uuid: created.memory.uuid, revision: initial.id });
  await settled(writer);
  expect(await writer.ok("get_doc", { uuid: created.memory.uuid })).toMatchObject({
    title: create.title, runtime: "codex", os: "linux", session: "headless", text: create.text, review: firstRead.review,
  });
  const archive = { uuid: created.memory.uuid, operation_id: "peer-archive" };
  await writer.ok("archive_memory", archive);
  await settled(writer);
  expect(await writer.ok("get_doc", { uuid: created.memory.uuid })).toMatchObject({ runtime: "codex", os: "linux", session: "headless", review: firstRead.review });
  await writer.ok("restore_doc", { uuid: created.memory.uuid });
  await settled(writer);
  expect((await writer.ok("get_memories", { runtime: "codex", os: "linux", session: "headless" })).memories)
    .toContainEqual(expect.objectContaining({ uuid: created.memory.uuid, runtime: "codex", os: "linux", session: "headless" }));
  expect(await peer.ok("get_doc", { uuid: created.memory.uuid })).toMatchObject({ review: firstRead.review });
  await writer.ok("archive_memory", { ...archive, operation_id: "peer-rearchive" });
  await settled(writer);
  await waitUntil("the peer to receive the target archive before deleting it", () =>
    isDirectoryEntryArchived(peer.instance.replicas.directory().doc, created.memory.uuid));
  await peer.ok("delete_doc", { uuid: created.memory.uuid });
  await peer.ok("archive_memory", { uuid: similar.lookalike.uuid, operation_id: "peer-delete-lookalike" });
  await settled(peer);
  await peer.ok("delete_doc", { uuid: similar.lookalike.uuid });
  await settled(peer);
  await waitUntil("the writer to learn both permanent deletions through the hub", () =>
    writer.instance.replicas.isDeleted(created.memory.uuid) && writer.instance.replicas.isDeleted(similar.lookalike.uuid));
  writer.instance.replicas.refresh();
  expect(await writer.call("get_doc", { uuid: created.memory.uuid })).toMatchObject({ isError: true, payload: { error: "doc_deleted" } });
  contentPurged(writer, [create.operation_id, replace.operation_id, archive.operation_id], created.memory.uuid);
  contentPurged(writer, ["peer-lookalike"], similar.lookalike.uuid);
  expect(JSON.stringify(writer.instance.store.memoryOperation(similar.input.operation_id))).not.toContain(similar.lookalike.title);
  await writer.close();

  writer = await server(local);
  for (const [tool, input] of [["save_memory", create], ["save_memory", replace], ["archive_memory", archive]] as const) {
    expect(await writer.call(tool, input)).toMatchObject({ isError: true, payload: { error: "doc_deleted", applied: false } });
  }
  const replayed = await writer.ok("save_memory", similar.input);
  expect(replayed).toEqual({ ...similar.result, similar_memories: similar.result.similar_memories.filter((row: { uuid: string }) => row.uuid !== similar.lookalike.uuid) });
  contentPurged(writer, [create.operation_id, replace.operation_id, archive.operation_id], created.memory.uuid);
  expect((await writer.ok("get_memories")).memories.map((row: { uuid: string }) => row.uuid)).toEqual([similar.result.memory.uuid]);
});

it("checks persisted versions after settle and deduplicates simultaneous same-computer operation ids under the writer lock", async () => {
  const config = testConfig();
  const first = await server(config);
  const second = await server({ ...config, sessionId: "second-memory-writer" });
  const { memory: original } = await first.ok("save_memory", memory("race-create"));
  await second.ok("get_doc", { uuid: original.uuid });
  const reached = barrier();
  const release = barrier();
  const settleSecond = second.instance.replicas.settle.bind(second.instance.replicas);
  vi.spyOn(second.instance.replicas, "settle").mockImplementationOnce(async () => {
    await settleSecond();
    reached.resolve();
    await release.promise;
  });
  const stale = second.call("save_memory", { ...original, operation_id: "race-stale", text: "Losing replacement" });
  await reached.promise;
  const refresh = vi.spyOn(second.instance.replicas, "refresh").mockImplementation(() => {});
  try {
    const won = await first.ok("save_memory", { ...original, operation_id: "race-winner", title: "Winning title", text: "Winning replacement" });
    expect(getMeta(second.instance.replicas.replica(original.uuid).doc).title).toBe(original.title);
    release.resolve();
    expect(await stale).toMatchObject({ isError: true, payload: { error: "stale_memory", applied: false, currentMemory: won.memory } });
  } finally { release.resolve(); await stale; refresh.mockRestore(); }
  expect((await second.ok("get_doc", { uuid: original.uuid })).text).toBe("Winning replacement");

  const bothSettled = barrier();
  let arrivals = 0;
  for (const rig of [first, second]) {
    const settle = rig.instance.replicas.settle.bind(rig.instance.replicas);
    vi.spyOn(rig.instance.replicas, "settle").mockImplementationOnce(async () => {
      await settle();
      arrivals += 1;
      if (arrivals === 2) bothSettled.resolve();
      await bothSettled.promise;
    });
  }
  const duplicateInput = memory("simultaneous-create", { title: "Single database operation" });
  const [one, two] = await Promise.all([first.ok("save_memory", duplicateInput), second.ok("save_memory", duplicateInput)]);
  expect(one).toEqual(two);
  expect((await second.ok("get_memories")).memories.filter((row: { title: string }) => row.title === duplicateInput.title)).toHaveLength(1);
  expect(first.instance.store.memoryOperation(duplicateInput.operation_id)).toEqual(second.instance.store.memoryOperation(duplicateInput.operation_id));
});
