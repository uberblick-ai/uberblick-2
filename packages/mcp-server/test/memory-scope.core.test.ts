import { getMetaMap } from "@uberblick/schema";
import { randomUUID } from "node:crypto";
import { afterEach, expect, it } from "vitest";
import type { Rig } from "./core-helpers.js";
import { startServer } from "./core-helpers.js";

let rig: Rig;
afterEach(async () => { await rig?.close(); });

const scope = { agent: "implementer", repository: "owner/repo", runtime: "codex", os: "linux", session: "headless" };
const fields = { title: "Scoped observation", description: "A reusable scope observation.", text: "A retained fact." };
const values = { runtime: ["claude", "codex"], os: ["linux", "macos", "windows"], session: ["headless", "interactive"] } as const;

it("exposes each scope in creation, reads, directory rows and metadata results, and clears it independently", async () => {
  rig = await startServer();
  const created = await rig.ok("create_doc", { title: fields.title, description: fields.description, kind: "memory", ...scope });
  expect(created).toMatchObject(scope);
  expect(await rig.ok("get_doc", { uuid: created.uuid })).toMatchObject(scope);
  expect((await rig.ok("list_docs", { kind: "memory" })).docs).toEqual([expect.objectContaining(scope)]);
  expect((await rig.ok("get_memories", scope)).memories).toEqual([expect.objectContaining(scope)]);
  for (const field of ["runtime", "os", "session"] as const) {
    for (const value of values[field]) {
      expect(await rig.ok("set_metadata", { uuid: created.uuid, [field]: value })).toMatchObject({ [field]: value });
    }
    for (const clear of ["", "   ", null]) {
      await rig.ok("set_metadata", { uuid: created.uuid, ...scope });
      const cleared = await rig.ok("set_metadata", { uuid: created.uuid, [field]: clear });
      expect(cleared).not.toHaveProperty(field);
      for (const other of ["agent", "repository", "runtime", "os", "session"] as const) {
        if (other !== field) expect(cleared[other]).toBe(scope[other]);
      }
      expect(await rig.ok("get_doc", { uuid: created.uuid })).not.toHaveProperty(field);
      expect((await rig.ok("get_memories")).memories[0]).not.toHaveProperty(field);
    }
  }
});

it("combines all scope filters while including unnamed fields and accepting future values exactly", async () => {
  rig = await startServer();
  const memories: Array<{ uuid: string } & Partial<typeof scope>> = [];
  for (const named of [{}, scope, { runtime: "claude" }, { os: "macos" }, { session: "interactive" }, { agent: "reviewer" }, { repository: "other/repo" }]) {
    const memory = await rig.ok("create_doc", { title: fields.title, description: fields.description, kind: "memory", ...named });
    memories.push({ uuid: memory.uuid, ...named });
  }
  for (const [filter, indices] of [
    [scope, [0, 1]],
    [{ runtime: "codex" }, [0, 1, 3, 4, 5, 6]],
    [{ os: "linux" }, [0, 1, 2, 4, 5, 6]],
    [{ session: "headless" }, [0, 1, 2, 3, 5, 6]],
    [{}, [0, 1, 2, 3, 4, 5, 6]],
  ] as const) {
    const result = await rig.ok("get_memories", filter);
    expect(result.memories.map((memory: { uuid: string }) => memory.uuid).sort())
      .toEqual(indices.map(index => memories[index]!.uuid).sort());
  }

  const future = { runtime: "future-runtime", os: "future-os", session: "future-session" };
  const uuid = memories[1]!.uuid;
  const map = getMetaMap(rig.instance.replicas.replica(uuid).doc);
  for (const [field, value] of Object.entries(future)) map.set(field, value);
  expect(await rig.ok("get_doc", { uuid })).toMatchObject(future);
  await rig.ok("set_metadata", { uuid, title: "Scoped observation from a future release" });
  expect(await rig.ok("get_doc", { uuid })).toMatchObject(future);
  expect((await rig.ok("list_docs", { kind: "memory" })).docs).toContainEqual(expect.objectContaining({ uuid, ...future }));
  const matched = await rig.ok("get_memories", { ...scope, ...future });
  expect(matched.memories).toContainEqual(expect.objectContaining({ uuid, ...future }));
  expect((await rig.ok("get_memories", scope)).memories).not.toContainEqual(expect.objectContaining({ uuid }));
});

it("refuses unknown or malformed writes atomically with the field and allowed values and rejects malformed filters", async () => {
  rig = await startServer();
  const memory = (await rig.ok("save_memory", { ...fields, ...scope, operation_id: randomUUID() })).memory;
  const page = await rig.ok("create_doc", { title: "Page", description: "Ordinary document." });
  for (const field of ["runtime", "os", "session"] as const) {
    for (const value of ["future-value", "UPPERCASE", " leading", "two values", 17, {}, []]) {
      for (const [tool, input] of [
        ["save_memory", { ...fields, ...memory, operation_id: randomUUID(), [field]: value }],
        ["create_doc", { title: "Must not exist", description: fields.description, kind: "memory", [field]: value }],
        ["set_metadata", { uuid: memory.uuid, title: "Must not change", [field]: value }],
      ] as const) {
        const before = rig.instance.store.logSize();
        expect(await rig.call(tool, input)).toMatchObject({ isError: true, payload: {
          error: `invalid_memory_${field}`, field, allowed: values[field], applied: false,
          message: expect.stringContaining(values[field][0]),
        } });
        expect(rig.instance.store.logSize()).toBe(before);
      }
    }
    for (const value of ["", " ", null, "Uppercase", " two", "two words", 17, []]) {
      expect(await rig.call("get_memories", { [field]: value })).toMatchObject({ isError: true, payload: { error: `invalid_memory_${field}`, field } });
    }
    for (const [tool, input] of [
      ["create_doc", { title: "Not a memory", description: fields.description, [field]: scope[field] }],
      ["set_metadata", { uuid: page.uuid, [field]: scope[field] }],
    ] as const) expect(await rig.call(tool, input)).toMatchObject({ isError: true, payload: { error: "memory_scope_unsupported", field } });
  }
  expect(await rig.ok("get_doc", { uuid: memory.uuid })).toMatchObject({ ...memory, ...scope });
});

it("versions every new scope, returns it on stale and similar results and clears omitted replacement fields", async () => {
  rig = await startServer();
  const { memory } = await rig.ok("save_memory", { ...fields, ...scope, operation_id: randomUUID() });
  expect(memory).toMatchObject(scope);
  const lookalike = await rig.ok("save_memory", { ...fields, operation_id: randomUUID() });
  expect(lookalike.similar_memories).toContainEqual(expect.objectContaining({ uuid: memory.uuid, ...scope }));
  let version = memory.version;
  for (const update of [{ runtime: "claude" }, { os: "windows" }, { session: "interactive" }]) {
    await rig.ok("set_metadata", { uuid: memory.uuid, ...update });
    const current = await rig.ok("get_doc", { uuid: memory.uuid });
    expect(current.version).not.toBe(version);
    version = current.version;
    expect(await rig.call("save_memory", { ...memory, operation_id: randomUUID() })).toMatchObject({ isError: true, payload: {
      error: "stale_memory", currentMemory: { ...update, version },
    } });
  }
  const current = await rig.ok("get_doc", { uuid: memory.uuid });
  const replacement = await rig.ok("save_memory", { ...fields, uuid: memory.uuid, version: current.version, operation_id: randomUUID() });
  for (const field of ["agent", "repository", "runtime", "os", "session"]) expect(replacement.memory).not.toHaveProperty(field);
  await rig.ok("archive_memory", { uuid: memory.uuid, operation_id: randomUUID() });
  await rig.ok("restore_doc", { uuid: memory.uuid });
  expect(await rig.ok("get_doc", { uuid: memory.uuid })).not.toHaveProperty("runtime");
});
