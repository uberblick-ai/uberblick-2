import { getBlocks, getMeta, isDirectoryEntryArchived } from "@uberblick/schema";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { removeTempDirs, startServer, tempDatabasePath, testConfig } from "./helpers.js";
import type { Rig } from "./helpers.js";

const rigs: Rig[] = [];
afterEach(async () => {
  for (const rig of rigs.splice(0)) await rig.close();
  removeTempDirs();
});

it.each(["save_memory", "archive_memory"])("%s persistence failure rolls back, publishes nothing and remains refused until restart", async tool => {
  const databasePath = tempDatabasePath();
  const rig = await startServer(testConfig({ databasePath }));
  rigs.push(rig);
  const { memory } = await rig.ok("save_memory", {
    operation_id: "initial", title: "Durable memory", description: "Persistence probe", text: "Original text",
  });
  await rig.ok("pin_doc", { uuid: memory.uuid, group: "Memories" });
  const replicas = rig.instance.replicas;
  const doc = replicas.replica(memory.uuid).doc;
  const directory = replicas.directory().doc;
  const sidebar = replicas.sidebar().doc;
  const inspector = new DatabaseSync(databasePath);
  const logRows = () => inspector.prepare("SELECT * FROM updates ORDER BY seq").all();
  const before = logRows();
  let published = 0;
  const observe = () => { published += 1; };
  for (const room of [doc, directory, sidebar]) room.on("update", observe);
  const stopAppends = rig.instance.store.onAppend(observe);
  const args = tool === "save_memory"
    ? { ...memory, operation_id: "failed", title: "Refused replacement", text: "Refused text" }
    : { uuid: memory.uuid, operation_id: "failed" };
  try {
    inspector.exec("CREATE TRIGGER reject_memory_operation BEFORE INSERT ON memory_operations WHEN NEW.operation_id = 'failed' BEGIN SELECT RAISE(ABORT, 'record refused'); END");
    expect(await rig.call(tool, args)).toMatchObject({ isError: true, payload: { error: "persistence_failed", applied: false } });
    expect(logRows()).toEqual(before);
    expect(rig.instance.store.memoryOperation("failed")).toBeNull();
    expect(getMeta(doc).title).toBe("Durable memory");
    expect(getBlocks(doc).map(block => block.text)).toEqual(["Original text"]);
    expect(isDirectoryEntryArchived(directory, memory.uuid)).toBe(false);
    expect(published).toBe(0);
    expect(await rig.call("get_doc", { uuid: memory.uuid })).toMatchObject({ isError: true, payload: { error: "persistence_failed" } });
    expect(await rig.call("get_memories")).toMatchObject({ isError: true, payload: { error: "persistence_failed" } });
    const status = await rig.ok("sync_status");
    expect(status.persistence).not.toBeNull();
    expect(status.hub.status).toBe("quarantined");
    inspector.exec("DROP TRIGGER reject_memory_operation");
  } finally {
    stopAppends();
    for (const room of [doc, directory, sidebar]) room.off("update", observe);
    inspector.close();
  }
  await rig.close();
  const restarted = await startServer(testConfig({ databasePath }));
  rigs.push(restarted);
  expect(await restarted.ok("get_doc", { uuid: memory.uuid })).toMatchObject({ title: "Durable memory", text: "Original text" });
  const retried = await restarted.ok(tool, args);
  if (tool === "save_memory") expect(retried.memory.text).toBe("Refused text");
  else expect(retried.archived).toBe(true);
});

it("a finalization failure reports the applied write and retries its tentative result after restart", async () => {
  const databasePath = tempDatabasePath();
  const rig = await startServer(testConfig({ databasePath }));
  rigs.push(rig);
  const inspector = new DatabaseSync(databasePath);
  const args = { operation_id: "finish", title: "Applied memory", description: "Finalization probe", text: "Persisted before the result" };
  let uuid = "";
  try {
    inspector.exec("CREATE TRIGGER reject_memory_finalization BEFORE UPDATE OF finalized ON memory_operations WHEN NEW.operation_id = 'finish' BEGIN SELECT RAISE(ABORT, 'finalization refused'); END");
    expect(await rig.call("save_memory", args)).toMatchObject({
      isError: true, payload: { error: "persistence_failed", applied: true, partial: false, operation_id: "finish" },
    });
    const tentative = rig.instance.store.memoryOperation("finish");
    expect(tentative?.result).toMatchObject({ memory: { title: args.title, text: args.text } });
    uuid = tentative!.uuid;
    expect(inspector.prepare("SELECT finalized FROM memory_operations WHERE operation_id = 'finish'").get()?.finalized).toBe(0);
    expect(getBlocks(rig.instance.replicas.replica(uuid).doc).map(block => block.text)).toEqual([args.text]);
    expect(await rig.call("get_doc", { uuid })).toMatchObject({ isError: true, payload: { error: "persistence_failed" } });
    inspector.exec("DROP TRIGGER reject_memory_finalization");
  } finally { inspector.close(); }
  await rig.close();
  const restarted = await startServer(testConfig({ databasePath }));
  rigs.push(restarted);
  const retried = await restarted.ok("save_memory", args);
  expect(retried.memory).toMatchObject({ uuid, title: args.title, text: args.text });
  expect((await restarted.ok("get_memories")).memories).toEqual([expect.objectContaining({ uuid })]);
  expect(await restarted.ok("save_memory", args)).toEqual(retried);
});
