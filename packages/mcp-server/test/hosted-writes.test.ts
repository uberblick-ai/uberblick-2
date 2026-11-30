/** Hosted replies follow real hub acknowledgement while stdio remains immediate. */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { readOriginUpdate } from "@uberblick/schema";
import { afterEach, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { createMcpRuntime, type UberblickMcpRuntime } from "../src/server.js";
import {
  cleanupTestResources, FailingStore, hubUrl, LIVE_HUB_SETTLE, startHub,
  startServer, testConfig, TEST_SECRET, waitUntil, WORKSPACE,
} from "./helpers.js";

const clients: (() => Promise<void>)[] = [];
const runtimes: UberblickMcpRuntime[] = [];
const hubs: (() => Promise<void>)[] = [];
const releases: (() => void)[] = [];

afterEach(async () => {
  for (const release of releases.splice(0)) release();
  await cleanupTestResources({
    clients: clients.splice(0),
    peers: runtimes.splice(0).map(runtime => () => runtime.close(performance.now() + 100)),
    hubs: hubs.splice(0),
    after: [() => vi.restoreAllMocks()],
  });
});

async function fixture(syncTimeoutMs: number = LIVE_HUB_SETTLE.syncTimeoutMs) {
  const hub = await startHub();
  hubs.push(() => hub.stop());
  const config = testConfig({
    authSecret: TEST_SECRET, hubUrl: hubUrl(hub.port), ...LIVE_HUB_SETTLE, syncTimeoutMs,
  });
  const runtime = createMcpRuntime(config, { waitForWriteAcknowledgement: true });
  runtimes.push(runtime);
  const { session, client, call } = await hostedClient(runtime);
  const created = await call("create_doc", {
    title: "Acknowledged hosted write", description: "Hosted writes wait for the hub.",
    blocks: [{ type: "paragraph", text: "Original" }],
  });
  return { hub, config, runtime, session, client, call, created };
}

async function hostedClient(runtime: UberblickMcpRuntime) {
  const session = runtime.openSession();
  const client = new Client({ name: "hosted writes", version: "1" });
  clients.push(() => client.close());
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([session.connect(serverTransport), client.connect(clientTransport)]);
  await client.listTools();
  const call = async (name: string, args: Record<string, unknown> = {}): Promise<any> => {
    const result = await client.callTool({ name, arguments: args });
    expect(result.isError).not.toBe(true);
    return result.structuredContent;
  };
  return { session, client, call };
}

function holdUpdates(hub: Awaited<ReturnType<typeof startHub>>, room: string) {
  let enter!: () => void;
  let release!: () => void;
  const entered = new Promise<void>(resolve => { enter = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  releases.push(release);
  const connection = hub.hocuspocus.documents.get(room)?.getConnections()[0];
  if (connection === undefined) throw new Error("The writer must have joined the room before holding its updates.");
  const stateless = connection.callbacks.statelessCallback;
  connection.onStatelessCallback(async payload => {
    if (readOriginUpdate(payload.payload) !== null) {
      enter();
      await held;
    }
    await stateless(payload);
  });
  return { entered, release };
}

it("acknowledges multi-room, document, sidebar and settings writes before replying", async () => {
  const { runtime, call, created } = await fixture();
  expect(created).toMatchObject({ applied: true, synced: true });
  expect(created.rooms.length).toBeGreaterThan(1);
  expect(created.rooms.every((room: { synced: boolean }) => room.synced)).toBe(true);
  for (const [name, args] of [
    ["edit_block", { uuid: created.uuid, block_id: created.blocks[0].id, old_text: "Original", new_text: "Acknowledged" }],
    ["set_metadata", { uuid: created.uuid, title: "Acknowledged metadata" }],
    ["pin_doc", { uuid: created.uuid, group: "Hosted" }],
    ["create_tag", { name: "hosted-write" }],
  ] as const) {
    expect(await call(name, args)).toMatchObject({ applied: true, synced: true });
  }
  const tags = await call("list_tags");
  const tag = tags.tags.find((entry: { name: string }) => entry.name === "hosted-write");
  expect(await call("set_metadata", { uuid: created.uuid, tags: [tag.id] }))
    .toMatchObject({ applied: true, synced: true });
  expect(await call("create_tag", { name: "hosted-write" }))
    .toMatchObject({ applied: true, synced: true });
  expect(runtime.store.pendingRooms()).toEqual([]);
});

it("syncs memory attribution and replays acknowledged results exactly across restore and hosted restart", async () => {
  const { config, runtime, client, call } = await fixture();
  const source = { reference: "owner/repo#2749", run: "hosted-create" };
  const create = { operation_id: "hosted-memory-create", title: "Hosted recollection", description: "One replayable observation", text: "Original memory text", source };
  const created = await call("save_memory", create);
  expect(created).toMatchObject({ applied: true, synced: true, memory: { text: create.text } });
  expect(created.rooms).toHaveLength(2);
  expect(created.rooms.every((room: { synced: boolean }) => room.synced)).toBe(true);
  expect(await call("save_memory", create)).toEqual(created);
  expect(await call("get_doc", { uuid: created.memory.uuid })).toMatchObject({ source });
  const replaceSource = { run: "hosted-replace" };
  const replace = { ...created.memory, operation_id: "hosted-memory-replace", title: "Updated hosted recollection", text: "Replacement memory text", source: replaceSource };
  const replaced = await call("save_memory", replace);
  expect(replaced).toMatchObject({ applied: true, synced: true, memory: { title: replace.title, text: replace.text } });
  expect(replaced.rooms.every((room: { synced: boolean }) => room.synced)).toBe(true);
  expect(await call("save_memory", replace)).toEqual(replaced);
  const confirmation = { operation_id: "hosted-memory-confirm", uuid: replaced.memory.uuid, version: replaced.memory.version, confirm: true, source: { run: "hosted-confirm" } };
  const confirmed = await call("save_memory", confirmation);
  expect(confirmed).toMatchObject({ applied: true, synced: true, memory: replaced.memory });
  expect(confirmed.rooms.every((room: { synced: boolean }) => room.synced)).toBe(true);
  const confirmedDoc = await call("get_doc", { uuid: replaced.memory.uuid });
  expect(confirmedDoc).toMatchObject({ source: replaceSource, confirmation: { confirmedAt: expect.any(String), source: confirmation.source } });

  const peer = await startServer(testConfig({ authSecret: TEST_SECRET, hubUrl: config.hubUrl, ...LIVE_HUB_SETTLE }));
  clients.push(() => peer.close());
  await waitUntil("the peer to receive the confirmed memory", async () =>
    (await peer.ok("get_memories")).memories.some((memory: { uuid: string; confirmation?: { source?: { run?: string } } }) =>
      memory.uuid === replaced.memory.uuid && memory.confirmation?.source?.run === confirmation.source.run));
  await waitUntil("the peer's confirmed memory room to hydrate", () => peer.instance.replicas.hydrated(replaced.memory.uuid));
  expect(await peer.ok("get_doc", { uuid: replaced.memory.uuid })).toMatchObject({ source: replaceSource, confirmation: confirmedDoc.confirmation });

  const archiveSource = { reference: "owner/repo#2751", run: "hosted-archive" };
  const archive = { operation_id: "hosted-memory-archive", uuid: created.memory.uuid, source: archiveSource };
  const archived = await call("archive_memory", archive);
  expect(archived).toMatchObject({ applied: true, synced: true, archived: true });
  expect(archived.rooms.every((room: { synced: boolean }) => room.synced)).toBe(true);
  expect(await call("get_doc", { uuid: archive.uuid })).toMatchObject({ source: replaceSource, confirmation: confirmedDoc.confirmation, archiveSource });
  await waitUntil("the archive source to reach the peer", async () =>
    (await peer.ok("get_doc", { uuid: archive.uuid })).archiveSource?.run === archiveSource.run);
  await call("restore_doc", { uuid: archive.uuid });
  const beforeReplay = runtime.store.logSize();
  expect(await call("archive_memory", archive)).toEqual(archived);
  expect(runtime.store.logSize()).toBe(beforeReplay);
  expect((await call("get_memories")).memories).toContainEqual(expect.objectContaining({ uuid: archive.uuid }));
  expect(await call("get_doc", { uuid: archive.uuid })).not.toHaveProperty("archiveSource");
  const latestConfirmation = { ...confirmation, operation_id: "hosted-memory-confirm-again", source: { run: "hosted-confirm-again" } };
  const latestConfirmed = await call("save_memory", latestConfirmation);
  const latestDoc = await call("get_doc", { uuid: archive.uuid });
  expect(latestDoc).toMatchObject({ source: replaceSource, confirmation: { source: latestConfirmation.source } });
  await waitUntil("the later confirmation and restore to reach the peer", async () => {
    const memory = await peer.ok("get_doc", { uuid: archive.uuid });
    return memory.confirmation?.source?.run === latestConfirmation.source.run && memory.archiveSource === undefined;
  });
  await client.close();
  await runtime.close();

  const reopened = createMcpRuntime(config, { waitForWriteAcknowledgement: true });
  runtimes.push(reopened);
  const resumed = await hostedClient(reopened);
  const beforeRestartReplay = reopened.store.logSize();
  expect(await resumed.call("save_memory", create)).toEqual(created);
  expect(await resumed.call("save_memory", replace)).toEqual(replaced);
  expect(await resumed.call("save_memory", confirmation)).toEqual(confirmed);
  expect(await resumed.call("save_memory", latestConfirmation)).toEqual(latestConfirmed);
  expect(await resumed.call("archive_memory", archive)).toEqual(archived);
  expect(reopened.store.logSize()).toBe(beforeRestartReplay);
  expect(await resumed.call("get_doc", { uuid: archive.uuid })).toMatchObject({ text: replace.text, source: replaceSource, confirmation: latestDoc.confirmation });
  expect(await resumed.call("get_doc", { uuid: archive.uuid })).not.toHaveProperty("archiveSource");
});

it("keeps a memory's first unsynced result stable after its delayed acknowledgement arrives", async () => {
  const { hub, runtime, call } = await fixture(1_000);
  const create = await call("save_memory", { operation_id: "delayed-memory-create", title: "Delayed recollection", description: "Acknowledgement may arrive later", text: "Before the wait" });
  const room = `${WORKSPACE}/${create.memory.uuid}`;
  const held = holdUpdates(hub, room);
  const replace = { ...create.memory, operation_id: "delayed-memory-replace", text: "After the wait" };
  const write = call("save_memory", replace);
  await held.entered;
  const first = await write;
  expect(first).toMatchObject({ applied: true, synced: false });
  expect(first.rooms).toContainEqual(expect.objectContaining({ room, synced: false }));
  held.release();
  await waitUntil("the delayed memory update to reach the hub", () => {
    runtime.replicas.refresh();
    return runtime.store.pendingRooms().length === 0;
  });
  const beforeReplay = runtime.store.logSize();
  expect(await call("save_memory", replace)).toEqual(first);
  expect(runtime.store.logSize()).toBe(beforeReplay);
});

it("refuses a memory result when a peer permanently deletes the memory during the acknowledgement wait", async () => {
  const { hub, runtime, config, call, client } = await fixture();
  const create = await call("save_memory", { operation_id: "deleted-held-memory-create", title: "A removed recollection", description: "Deletion wins over an outstanding reply", text: "Earlier removed content" });
  const uuid = create.memory.uuid;
  const peer = await startServer(testConfig({ authSecret: TEST_SECRET, hubUrl: config.hubUrl, ...LIVE_HUB_SETTLE }));
  clients.push(() => peer.close());
  await waitUntil("the deleting peer to receive the memory", async () =>
    (await peer.ok("get_memories")).memories.some((row: { uuid: string }) => row.uuid === uuid));
  await waitUntil("the deleting peer's memory room to hydrate", () => peer.instance.replicas.hydrated(uuid));
  const held = holdUpdates(hub, `${WORKSPACE}/${uuid}`);
  const write = client.callTool({ name: "save_memory", arguments: {
    ...create.memory, operation_id: "deleted-held-memory-replace", text: "This deleted content must never be returned",
  } });
  const finished = write.then(() => {}, () => {});
  try {
    await held.entered;
    const written = Y.decodeStateVector(Y.encodeStateVector(runtime.replicas.directory().doc));
    await waitUntil("the deleting peer to receive the held replacement's directory update", () => {
      const received = Y.decodeStateVector(Y.encodeStateVector(peer.instance.replicas.directory().doc));
      return [...written].every(([author, clock]) => (received.get(author) ?? 0) >= clock);
    });
    await peer.ok("archive_memory", { uuid, operation_id: "peer-deleting-held-memory" });
    expect(await peer.instance.replicas.waitForSettled()).toMatchObject({ caughtUp: true });
    await peer.ok("delete_doc", { uuid });
    expect(await peer.instance.replicas.waitForSettled()).toMatchObject({ caughtUp: true });
    await waitUntil("the waiting runtime to receive permanent deletion", () => runtime.replicas.isDeleted(uuid));
    held.release();
    const result = await write;
    expect(result.isError).toBe(true);
    const content = result.content as Array<{ type: string; text?: string }>;
    expect(JSON.parse(content[0]!.text!)).toMatchObject({ error: "doc_deleted" });
    expect(JSON.stringify(result)).not.toContain("This deleted content must never be returned");
    expect(runtime.store.memoryOperation("deleted-held-memory-replace"))
      .toMatchObject({ deleted: true, result: null });
  } finally {
    held.release();
    await finished;
  }
});

it("keeps the admitted call busy until the hub acknowledges its write", async () => {
  const { hub, runtime, session, call, created } = await fixture();
  const room = `${WORKSPACE}/${created.uuid}`;
  const held = holdUpdates(hub, room);
  let answered = false;
  const write = call("edit_block", {
    uuid: created.uuid, block_id: created.blocks[0].id, old_text: "Original", new_text: "Held update",
  }).then(result => { answered = true; return result; });
  await held.entered;
  expect(runtime.store.pendingRooms().some(entry => entry.room === room)).toBe(true);
  expect(answered).toBe(false);
  expect(session.activeCalls).toBe(1);
  held.release();
  expect(await write).toMatchObject({ applied: true, synced: true });
  expect(session.activeCalls).toBe(0);
});

it("returns an applied unsynced write when a connected hub withholds acknowledgement past the bound", async () => {
  const { hub, runtime, call, created } = await fixture(1_000);
  const room = `${WORKSPACE}/${created.uuid}`;
  const held = holdUpdates(hub, room);
  const write = call("set_metadata", { uuid: created.uuid, title: "Still only local" });
  await held.entered;
  expect(await write).toMatchObject({ applied: true, synced: false });
  expect(runtime.store.pendingRooms().some(entry => entry.room === room)).toBe(true);
  held.release();
  await waitUntil("the bounded hosted write to be acknowledged later", () => {
    runtime.replicas.refresh();
    return runtime.store.pendingRooms().length === 0;
  });
});

it("includes an implicit directory update in the acknowledgement of a document metadata write", async () => {
  const { hub, runtime, call, created } = await fixture(1_000);
  const directory = runtime.replicas.directory().room;
  const held = holdUpdates(hub, directory);
  const write = call("set_metadata", { uuid: created.uuid, title: "Directory also needs acknowledgement" });
  await held.entered;
  expect(await write).toMatchObject({ applied: true, synced: false });
  expect(runtime.replicas.isRoomQuiet(`${WORKSPACE}/${created.uuid}`)).toBe(true);
  expect(runtime.store.pendingRooms().some(entry => entry.room === directory)).toBe(true);
  held.release();
});

it("keeps concurrently admitted writes' acknowledgement rooms independent", async () => {
  const { hub, runtime, session, call, created } = await fixture(1_000);
  const second = await call("create_doc", {
    title: "Independent write", description: "Another room has its own acknowledgement.",
    blocks: [{ type: "paragraph", text: "Original second" }],
  });
  const firstRoom = `${WORKSPACE}/${created.uuid}`;
  const secondRoom = `${WORKSPACE}/${second.uuid}`;
  const firstGate = holdUpdates(hub, firstRoom);
  const secondGate = holdUpdates(hub, secondRoom);
  const acknowledgements = vi.spyOn(runtime.replicas, "waitForSettled");
  let releaseSettles!: () => void;
  const settled = new Promise<void>(resolve => { releaseSettles = resolve; });
  releases.push(releaseSettles);
  let ready = 0;
  const settle = runtime.replicas.settle.bind(runtime.replicas);
  const spy = vi.spyOn(runtime.replicas, "settle").mockImplementation(async options => {
    await settle(options);
    ready += 1;
    await settled;
  });
  const firstWrite = call("edit_block", {
    uuid: created.uuid, block_id: created.blocks[0].id, old_text: "Original", new_text: "First independent write",
  });
  const secondWrite = call("edit_block", {
    uuid: second.uuid, block_id: second.blocks[0].id, old_text: "Original second", new_text: "Second independent write",
  });
  await waitUntil("both admitted writes to finish their opening settle", () => ready === 2);
  spy.mockRestore();
  releaseSettles();
  await Promise.all([firstGate.entered, secondGate.entered]);
  expect(session.activeCalls).toBe(2);
  firstGate.release();
  try {
    expect(await firstWrite).toMatchObject({ applied: true, synced: true });
    const firstWait = acknowledgements.mock.calls.findIndex(([options]) => options?.rooms?.includes(firstRoom));
    expect(firstWait).toBeGreaterThanOrEqual(0);
    expect(await acknowledgements.mock.results[firstWait]?.value).toEqual({ caughtUp: true, reason: "caught-up" });
    expect(session.activeCalls).toBe(1);
    expect(runtime.store.pendingRooms().some(entry => entry.room === secondRoom)).toBe(true);
  } finally {
    secondGate.release();
    await secondWrite;
  }
  expect(await secondWrite).toMatchObject({ applied: true, synced: true });
});

it("keeps hosted writes applied and unsynced when the hub is down", async () => {
  const { hub, runtime, call, created } = await fixture();
  await hub.stop();
  const before = performance.now();
  expect(await call("set_metadata", { uuid: created.uuid, title: "Offline hosted write" }))
    .toMatchObject({ applied: true, synced: false });
  expect(performance.now() - before).toBeLessThan(5_000);
  expect(runtime.store.pendingRooms().length).toBeGreaterThan(0);
});

it("keeps stdio replies immediate while a real hub holds the write", async () => {
  const hub = await startHub();
  hubs.push(() => hub.stop());
  const rig = await startServer(testConfig({ authSecret: TEST_SECRET, hubUrl: hubUrl(hub.port), ...LIVE_HUB_SETTLE }));
  clients.push(() => rig.close());
  const created = await rig.ok("create_doc", { title: "Local reply", description: "Stdio remains immediate." });
  expect((await rig.instance.replicas.waitForSettled()).caughtUp).toBe(true);
  const held = holdUpdates(hub, `${WORKSPACE}/${created.uuid}`);
  expect(await rig.ok("set_metadata", { uuid: created.uuid, title: "No acknowledgement wait" }))
    .toMatchObject({ applied: true, synced: false });
  await held.entered;
  held.release();
});

it("preserves partial persistence failures when the acknowledgement wait itself fails", async () => {
  const config = testConfig();
  const store = new FailingStore(config.databasePath, WORKSPACE);
  const runtime = createMcpRuntime(config, { store, waitForWriteAcknowledgement: true });
  runtimes.push(runtime);
  const session = runtime.openSession();
  const client = new Client({ name: "failed hosted write", version: "1" });
  clients.push(() => client.close());
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([session.connect(serverTransport), client.connect(clientTransport)]);
  store.failing = true;
  store.failRoom = room => room.endsWith("/_directory");
  vi.spyOn(runtime.replicas, "waitForSettled").mockRejectedValueOnce(new Error("wait failed"));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const result = await client.callTool({
    name: "create_doc", arguments: { title: "Partial", description: "Keep the accepted room." },
  }) as CallToolResult;
  expect(result.isError).toBe(true);
  const content = result.content[0];
  if (content?.type !== "text") throw new Error("Expected a JSON failure.");
  expect(JSON.parse(content.text)).toMatchObject({
    error: "persistence_failed", applied: false, partial: true, synced: false, rolledBack: false,
    completed: [{ purpose: "document", applied: true, synced: false }], failed: { purpose: "directory" },
  });
});
