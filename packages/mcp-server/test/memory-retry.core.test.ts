import { appendBlock, initDoc, setKind, upsertDirectoryEntry } from "@uberblick/schema";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import * as Y from "yjs";
import { memoryValue } from "../src/tools/memory.js";
import { startServer } from "./core-helpers.js";
import type { Rig } from "./core-helpers.js";

let rig: Rig;
afterEach(async () => { await rig?.close(); });
const fields = { title: "Retry a memory write", description: "Any runtime: recover the refused call.", text: "Original fact" };

it("does not record an archived-memory refusal and accepts the identical operation after restore", async () => {
  rig = await startServer();
  const { memory } = await rig.ok("save_memory", { ...fields, operation_id: "create" });
  await rig.ok("archive_memory", { uuid: memory.uuid, operation_id: "archive" });
  const args = { ...memory, text: "Corrected fact", operation_id: "replace" };
  const before = rig.instance.store.logSize();
  expect(await rig.call("save_memory", args)).toMatchObject({
    isError: true, payload: { error: "doc_archived", applied: false, partial: false },
  });
  expect(rig.instance.store.memoryOperation(args.operation_id)).toBeNull();
  expect(rig.instance.store.logSize()).toBe(before);
  expect(rig.instance.replicas.persistenceError()).toBeNull();

  await rig.ok("restore_doc", { uuid: memory.uuid });
  expect((await rig.ok("get_doc", { uuid: memory.uuid })).version).toBe(memory.version);
  const saved = await rig.ok("save_memory", args);
  expect(saved.memory).toMatchObject({ uuid: memory.uuid, text: args.text });
  const after = rig.instance.store.logSize();
  expect(await rig.ok("save_memory", args)).toEqual(saved);
  expect(rig.instance.store.logSize()).toBe(after);
});

it("does not record a hydration refusal and accepts the identical operation once the room arrives", async () => {
  rig = await startServer();
  const uuid = randomUUID();
  const incoming = new Y.Doc();
  try {
    initDoc(incoming, { uuid, title: fields.title, description: fields.description });
    setKind(incoming, "memory");
    appendBlock(incoming, { type: "paragraph", text: fields.text });
    const args = { ...memoryValue(incoming, uuid), text: "Hydrated replacement", operation_id: "after-hydration" };
    upsertDirectoryEntry(rig.instance.replicas.directory().doc, { uuid, title: fields.title, kind: "memory" });
    const before = rig.instance.store.logSize();
    expect(await rig.call("save_memory", args)).toMatchObject({
      isError: true, payload: { error: "doc_not_hydrated", recoveryClass: "retry", applied: false, partial: false },
    });
    expect(rig.instance.store.memoryOperation(args.operation_id)).toBeNull();
    expect(rig.instance.store.logSize()).toBe(before);
    expect(rig.instance.replicas.persistenceError()).toBeNull();

    Y.applyUpdate(rig.instance.replicas.replica(uuid).doc, Y.encodeStateAsUpdate(incoming));
    expect((await rig.ok("save_memory", args)).memory).toMatchObject({ uuid, text: args.text });
  } finally { incoming.destroy(); }
});

it("does not record an archive refusal and accepts the identical operation after the directory arrives", async () => {
  rig = await startServer();
  const uuid = randomUUID();
  const args = { uuid, operation_id: "after-directory" };
  const before = rig.instance.store.logSize();
  expect(await rig.call("archive_memory", args)).toMatchObject({
    isError: true, payload: { error: "doc_not_found", applied: false, partial: false },
  });
  expect(rig.instance.store.memoryOperation(args.operation_id)).toBeNull();
  expect(rig.instance.store.logSize()).toBe(before);
  expect(rig.instance.replicas.persistenceError()).toBeNull();

  upsertDirectoryEntry(rig.instance.replicas.directory().doc, { uuid, title: fields.title, kind: "memory" });
  expect(await rig.ok("archive_memory", args)).toMatchObject({ uuid, archived: true });
});
