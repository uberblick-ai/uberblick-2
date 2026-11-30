import { randomUUID } from "node:crypto";
import { getDirectoryEntry, getMetaMap, upsertDirectoryEntry } from "@uberblick/schema";
import { afterEach, expect, it } from "vitest";
import { startServer } from "./core-helpers.js";
import type { Rig } from "./core-helpers.js";

let rig: Rig;
afterEach(async () => { await rig?.close(); });
const fields = { title: "Remember platypus", description: "A freshwater observation.", text: "Keep **literal** text.\n\nWith a second paragraph." };
function save(input: Record<string, unknown> = {}) {
  return rig.ok("save_memory", { operation_id: randomUUID(), ...fields, ...input });
}

it("creates scoped literal memories, discovers look-alikes by title or description and never refuses duplicates", async () => {
  rig = await startServer();
  const first = await save({ agent: "implementer", repository: "Owner/Repo" });
  expect(first).toMatchObject({ memory: { ...fields, agent: "implementer", repository: "owner/repo", version: expect.any(String) }, applied: true });
  expect(await rig.ok("get_doc", { uuid: first.memory.uuid })).toMatchObject({ ...first.memory, kind: "memory" });
  expect((await rig.ok("get_memories", { agent: "implementer", repository: "OWNER/REPO" })).memories).toEqual([
    expect.objectContaining({ uuid: first.memory.uuid, agent: "implementer", repository: "owner/repo" }),
  ]);
  const descriptionMatch = await save({ title: "Separate title", description: "Platypus swimmer" });
  expect(descriptionMatch.similar_memories).toContainEqual(expect.objectContaining({ uuid: first.memory.uuid }));
  const bodyOnly = await save({ title: "Unrelated", description: "Different", text: "Platypus freshwater" });
  const archived = await save();
  await rig.ok("archive_memory", { operation_id: randomUUID(), uuid: archived.memory.uuid });
  await rig.ok("create_doc", { title: fields.title, description: fields.description });
  const duplicate = await save();
  expect(duplicate.memory.uuid).not.toBe(first.memory.uuid);
  expect(duplicate.similar_memories.map((row: { uuid: string }) => row.uuid).sort()).toEqual([first.memory.uuid, descriptionMatch.memory.uuid].sort());
  expect(duplicate.similar_memories).not.toContainEqual(expect.objectContaining({ uuid: bodyOnly.memory.uuid }));
});

it("refuses regular pages, decisions, unknown targets and invalid scope without changing rooms", async () => {
  rig = await startServer();
  const regular = await rig.ok("create_doc", { title: "Page", description: "Regular" });
  const decision = await rig.ok("create_doc", { title: "Decision?", description: "Decision", kind: "decision" });
  for (const [uuid, error] of [[regular.uuid, "memory_required"], [decision.uuid, "memory_required"], [randomUUID(), "doc_not_found"]]) {
    const before = rig.instance.store.logSize();
    for (const [tool, args] of [
      ["save_memory", { ...fields, uuid, version: "old" }], ["archive_memory", { uuid }],
    ] as const) {
      expect(await rig.call(tool, { operation_id: randomUUID(), ...args })).toMatchObject({ isError: true, payload: { error, applied: false, partial: false } });
      expect(rig.instance.store.logSize()).toBe(before);
    }
  }
  const before = rig.instance.store.logSize();
  expect(await rig.call("save_memory", { ...fields, operation_id: "invalid", agent: "Implementer" })).toMatchObject({ isError: true, payload: { error: "invalid_memory_agent" } });
  expect(rig.instance.store.logSize()).toBe(before);
});

it("versions title, description, all body text and both scope fields, returning accepted replacement input on refusal", async () => {
  rig = await startServer();
  const { memory } = await save({ agent: "implementer", repository: "owner/repo" });
  let version = memory.version;
  for (const update of [{ title: "Narrowed" }, { description: "Only in headless Linux sessions" }, { agent: "reviewer" }, { repository: "another/repo" }]) {
    await rig.ok("set_metadata", { uuid: memory.uuid, ...update });
    const current = await rig.ok("get_doc", { uuid: memory.uuid });
    expect(current.version).not.toBe(version);
    version = current.version;
  }
  const current = await rig.ok("get_doc", { uuid: memory.uuid });
  await rig.ok("edit_block", { uuid: memory.uuid, block_id: current.blocks[0].id, old_text: current.blocks[0].text, new_text: "Narrowed observation", rev: current.blocks[0].rev });
  const changed = await rig.ok("get_doc", { uuid: memory.uuid });
  expect(changed.version).not.toBe(version);
  const before = rig.instance.store.logSize();
  const args = { operation_id: "stale", ...memory, text: "My old edit" };
  const refused = await rig.call("save_memory", args);
  expect(refused).toMatchObject({ isError: true, payload: { error: "stale_memory", currentMemory: { uuid: memory.uuid, title: changed.title, description: changed.description, text: changed.text, version: changed.version, agent: "reviewer", repository: "another/repo" } } });
  expect(rig.instance.store.logSize()).toBe(before);
  const { agent: _agent, repository: _repository, ...merged } = refused.payload.currentMemory;
  const replacement = await rig.ok("save_memory", { ...merged, text: "Merged observation", operation_id: "merged" });
  expect(replacement.memory).toMatchObject({ uuid: memory.uuid, text: "Merged observation" });
  expect(replacement.memory).not.toHaveProperty("agent");
  expect(replacement.memory).not.toHaveProperty("repository");
  expect((await rig.ok("get_memories", { agent: "implementer", repository: "owner/repo" })).memories).toContainEqual(expect.objectContaining({ uuid: memory.uuid }));
  expect(await rig.call("save_memory", args)).toMatchObject({
    isError: true, payload: { error: "stale_memory", currentMemory: replacement.memory },
  });
});

it("replays create, replacement and archive without reapplying, rejects changed input and lets restore win over archive retry", async () => {
  rig = await startServer();
  const args = { ...fields, operation_id: "create" };
  const created = await rig.ok("save_memory", args);
  const replace = { ...created.memory, operation_id: "replace", title: "Replacement", text: "Replacement text" };
  const replaced = await rig.ok("save_memory", replace);
  const archive = { operation_id: "archive", uuid: created.memory.uuid };
  await rig.ok("pin_doc", { uuid: archive.uuid, group: "Memories" });
  const archived = await rig.ok("archive_memory", archive);
  expect(archived.rooms.map((room: { purpose: string }) => room.purpose).sort()).toEqual(["directory", "sidebar"]);
  expect((await rig.ok("get_sidebar")).groups.flatMap((group: { docs: unknown[] }) => group.docs)).toEqual([]);
  expect((await rig.ok("get_memories")).memories).toEqual([]);
  expect((await rig.ok("list_docs", { kind: "memory" })).docs).toEqual([]);
  await rig.ok("restore_doc", { uuid: archive.uuid });
  const before = rig.instance.store.logSize();
  expect(await rig.ok("save_memory", args)).toEqual(created);
  expect(await rig.ok("save_memory", replace)).toEqual(replaced);
  expect(await rig.ok("archive_memory", archive)).toEqual(archived);
  expect(await rig.call("save_memory", { ...args, text: "different" })).toMatchObject({ isError: true, payload: { error: "operation_id_conflict" } });
  expect(await rig.call("archive_memory", { ...archive, operation_id: args.operation_id })).toMatchObject({ isError: true, payload: { error: "operation_id_conflict" } });
  expect(rig.instance.store.logSize()).toBe(before);
  expect((await rig.ok("get_memories")).memories).toContainEqual(expect.objectContaining({ uuid: archive.uuid }));
  expect((await rig.ok("get_doc", { uuid: archive.uuid })).text).toBe("Replacement text");
});

it("archives directory-only memories and refuses mismatched hydrated kinds", async () => {
  rig = await startServer();
  const uuid = randomUUID();
  upsertDirectoryEntry(rig.instance.replicas.directory().doc, { uuid, title: "Unhydrated memory", kind: "memory" });
  expect(await rig.ok("archive_memory", { uuid, operation_id: "stub" })).toMatchObject({ uuid, archived: true });
  expect(getDirectoryEntry(rig.instance.replicas.directory().doc, uuid)?.deleted).toBe(true);
  const { memory } = await save();
  getMetaMap(rig.instance.replicas.replica(memory.uuid).doc).delete("kind");
  expect(await rig.call("archive_memory", { uuid: memory.uuid, operation_id: "mismatch" })).toMatchObject({ isError: true, payload: { error: "memory_required" } });
});
