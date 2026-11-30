import { getDirectoryEntry } from "@uberblick/schema";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { Rig } from "./core-helpers.js";
import { startServer } from "./core-helpers.js";

let rig: Rig;
afterEach(async () => { vi.restoreAllMocks(); await rig?.close(); });

const fields = { title: "A traced observation", description: "When the observation applies.", text: "The retained fact." };
const scope = { agent: "implementer", repository: "owner/repo", runtime: "codex", os: "linux", session: "headless" };
const source = { reference: "owner/repo#2749", run: "trace-run_1" };
const confirmer = { reference: "owner/repo#2750", run: "confirmation_2" };
const save = (args: Record<string, unknown> = {}) => rig.ok("save_memory", { ...fields, ...scope, ...args, operation_id: randomUUID() });
const read = (uuid: string) => rig.ok("get_doc", { uuid });
const row = async (uuid: string) => (await rig.ok("get_memories", scope)).memories.find((memory: { uuid: string }) => memory.uuid === uuid);
const confirm = (memory: { uuid: string; version: string }, args: Record<string, unknown> = {}) =>
  rig.ok("save_memory", { uuid: memory.uuid, version: memory.version, confirm: true, ...args, operation_id: randomUUID() });

it("records each accepted source shape, clears the earlier writer on changes and leaves legacy memories unattributed", async () => {
  rig = await startServer();
  for (const named of [source, { reference: source.reference }, { reference: "owner/repo#9007199254740992" }, { run: source.run }, { run: "a".repeat(128) }]) {
    const { memory } = await save({ source: named });
    expect(await read(memory.uuid)).toMatchObject({ source: named });
    expect(await row(memory.uuid)).toMatchObject({ source: named });
    expect(await read(memory.uuid)).not.toHaveProperty("confirmation");
  }
  const { memory } = await save({ source });
  await confirm(memory, { source: confirmer });
  const replaced = (await save({ uuid: memory.uuid, version: memory.version, text: "A corrected fact.", source: { run: "replacement" } })).memory;
  expect(replaced.version).not.toBe(memory.version);
  for (const view of [await read(memory.uuid), await row(memory.uuid)]) {
    expect(view).toMatchObject({ source: { run: "replacement" } });
    expect(view).not.toHaveProperty("confirmation");
  }
  const unnamed = (await save({ uuid: memory.uuid, version: replaced.version, text: "The final fact." })).memory;
  expect(unnamed.version).not.toBe(replaced.version);
  for (const view of [await read(memory.uuid), await row(memory.uuid)]) {
    expect(view).not.toHaveProperty("source");
    expect(view).not.toHaveProperty("confirmation");
  }
  const legacy = await rig.ok("create_doc", { title: fields.title, description: fields.description, kind: "memory" });
  expect(await read(legacy.uuid)).not.toHaveProperty("source");
  expect(await row(legacy.uuid)).not.toHaveProperty("source");
});

it("refuses malformed attribution before writing content, an archive or an operation record", async () => {
  rig = await startServer();
  const { memory } = await save({ source });
  const invalid = [
    null, {}, "owner/repo#1", { reference: "https://github.com/owner/repo/issues/1" },
    { reference: "owner/repo#0" }, { reference: "owner/repo#-1" },
    { reference: "owner/repo#1 trailing" }, { reference: "owner/repo#1\n" },
    { run: "" }, { run: "/tmp/memory" }, { run: "example.com" }, { run: "agent@example.com" },
    { run: "two words" }, { run: "valid\n" }, { run: "a".repeat(129) }, { run: "rún" }, { run: "valid", extra: "untrusted" },
  ];
  const before = rig.instance.store.logSize();
  for (const named of invalid) {
    for (const [tool, args] of [
      ["save_memory", { ...fields, source: named }],
      ["save_memory", { ...memory, source: named, text: "Must not replace" }],
      ["save_memory", { uuid: memory.uuid, version: memory.version, confirm: true, source: named }],
      ["archive_memory", { uuid: memory.uuid, source: named }],
    ] as const) {
      const operation_id = randomUUID();
      expect((await rig.call(tool, { ...args, operation_id })).isError).toBe(true);
      expect(rig.instance.store.memoryOperation(operation_id)).toBeNull();
      expect(rig.instance.store.logSize()).toBe(before);
    }
  }
  expect(await read(memory.uuid)).toMatchObject({ ...memory, source });
  expect((await rig.ok("get_memories")).memories).toHaveLength(1);
});

it("confirms exactly the read version while preserving content, scope, writer and edit time", async () => {
  rig = await startServer();
  const { memory } = await save({ source });
  const original = await read(memory.uuid);
  const originalRow = await row(memory.uuid);
  const updatedAt = getDirectoryEntry(rig.instance.replicas.directory().doc, memory.uuid)?.updatedAt;
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2030-01-02T03:04:05.006Z"));
  const confirmation = { confirmedAt: "2030-01-02T03:04:05.006Z", source: confirmer };
  const confirmed = await confirm(memory, { source: confirmer });
  expect(confirmed.memory).toEqual(memory);
  expect(await read(memory.uuid)).toEqual({ ...original, confirmation, rev: expect.any(String) });
  expect(await row(memory.uuid)).toEqual({ ...originalRow, confirmation });
  expect(getDirectoryEntry(rig.instance.replicas.directory().doc, memory.uuid)?.updatedAt).toBe(updatedAt);
  await save({ ...memory, source: { run: "not-a-writer" } });
  expect(await row(memory.uuid)).toEqual({ ...originalRow, confirmation });
  clock.mockReturnValue(Date.parse("2030-02-03T04:05:06.007Z"));
  await confirm(memory);
  const unnamed = { confirmedAt: "2030-02-03T04:05:06.007Z" };
  expect(await read(memory.uuid)).toMatchObject({ source, version: memory.version, confirmation: unnamed });
  expect((await read(memory.uuid)).confirmation).toEqual(unnamed);
  expect(await row(memory.uuid)).toEqual({ ...originalRow, confirmation: unnamed });

  const replacement = (await save({ ...memory, text: "New fact.", source })).memory;
  const before = rig.instance.store.logSize();
  const operation_id = "stale-confirmation";
  expect(await rig.call("save_memory", { uuid: memory.uuid, version: memory.version, confirm: true, source: confirmer, operation_id }))
    .toMatchObject({ isError: true, payload: { error: "stale_memory", currentMemory: replacement, applied: false } });
  expect(rig.instance.store.logSize()).toBe(before);
  expect(rig.instance.store.memoryOperation(operation_id)).toBeNull();
  expect(await read(memory.uuid)).not.toHaveProperty("confirmation");
});

it("requires confirmation targets and versions and refuses changes smuggled into confirmation calls", async () => {
  rig = await startServer();
  const { memory } = await save({ source });
  const before = rig.instance.store.logSize();
  for (const args of [
    { confirm: true }, { confirm: true, uuid: memory.uuid }, { confirm: true, version: memory.version },
    ...Object.entries({ ...fields, ...scope }).map(([field, value]) => ({ uuid: memory.uuid, version: memory.version, confirm: true, [field]: value })),
    { uuid: memory.uuid, version: memory.version },
  ]) {
    expect((await rig.call("save_memory", { ...args, operation_id: randomUUID() })).isError).toBe(true);
    expect(rig.instance.store.logSize()).toBe(before);
  }
  expect(await read(memory.uuid)).not.toHaveProperty("confirmation");
});

it("hides content attribution after another writer changes title, discovery text, body or any scope", async () => {
  rig = await startServer();
  for (const change of [
    { title: "Changed elsewhere" }, { description: "Changed discovery text" }, { text: "Changed body" },
    { agent: "reviewer" }, { repository: "other/repo" }, { runtime: "claude" }, { os: "macos" }, { session: "interactive" },
  ]) {
    const { memory } = await save({ source });
    await confirm(memory, { source: confirmer });
    const original = await read(memory.uuid);
    if ("text" in change) await rig.ok("edit_block", { uuid: memory.uuid, block_id: original.blocks[0].id, old_text: original.blocks[0].text, new_text: change.text });
    else await rig.ok("set_metadata", { uuid: memory.uuid, ...change });
    const changed = await read(memory.uuid);
    expect(changed.version).not.toBe(memory.version);
    expect(changed).not.toHaveProperty("source");
    expect(changed).not.toHaveProperty("confirmation");
  }
});

it("keeps content and confirmation across archive and restore, exposing only the current archive source", async () => {
  rig = await startServer();
  const { memory } = await save({ source });
  await confirm(memory, { source: confirmer });
  const original = await read(memory.uuid);
  const archiveSource = { reference: "owner/repo#2751", run: "archive-run" };
  await rig.ok("archive_memory", { uuid: memory.uuid, source: archiveSource, operation_id: "archive-source" });
  expect(await read(memory.uuid)).toMatchObject({ source, confirmation: original.confirmation, archiveSource, version: memory.version });
  await rig.ok("archive_memory", { uuid: memory.uuid, operation_id: "already-archived" });
  expect(await read(memory.uuid)).toMatchObject({ archiveSource });
  expect((await rig.ok("get_memories")).memories).toEqual([]);
  await rig.ok("restore_doc", { uuid: memory.uuid });
  expect(await read(memory.uuid)).toMatchObject({ source, confirmation: original.confirmation, version: memory.version });
  expect(await read(memory.uuid)).not.toHaveProperty("archiveSource");
  expect(await row(memory.uuid)).toMatchObject({ source, confirmation: original.confirmation });
  await rig.ok("archive_memory", { uuid: memory.uuid, operation_id: "unnamed-archive" });
  expect(await read(memory.uuid)).toMatchObject({ source, confirmation: original.confirmation, version: memory.version });
  expect(await read(memory.uuid)).not.toHaveProperty("archiveSource");
});
