import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteDirectoryEntry, directoryRoom } from "@uberblick/schema";
import * as Y from "yjs";
import { MirrorStore } from "../src/store.js";
import { WORKSPACE, removeTempDirs } from "./core-helpers.js";

const UUID = "3f2b0a6c-8b1e-4a55-9c47-0d5d1e6b7a90";
const LINKED = "9a1c7d2e-4f60-4b18-8f3a-2c5e9b0d6c11";

const GITHUB_ITEM = "uberblick-ai/uberblick-2#1125";

const stores: MirrorStore[] = [];

function store(databasePath: string): MirrorStore {
  const opened = new MirrorStore(databasePath, WORKSPACE);
  stores.push(opened);
  return opened;
}

afterEach(() => {
  for (const opened of stores.splice(0)) {
    opened.close();
  }
  removeTempDirs();
});

describe("a payload that is a view into a larger buffer", () => {
  it("is logged as the view, not as the buffer behind it", () => {
    // Yjs hands out `Uint8Array`s, and nothing promises they start at byte zero
    // of their own `ArrayBuffer`. A binding that binds the backing buffer rather
    // than the view writes a corrupt update that only fails on replay, far from
    // here — so the bytes are checked at the boundary they cross.
    const opened = store(":memory:");
    const backing = new Uint8Array([0xff, 0xff, 1, 2, 3, 0xff]);
    const payload = backing.subarray(2, 5);

    const seq = opened.appendUpdate("a-room", payload, "remote");
    const [logged] = opened.updatesAfter("a-room", seq - 1);
    expect(logged?.payload).toBeInstanceOf(Uint8Array);
    expect(Array.from(logged?.payload ?? [])).toEqual([1, 2, 3]);
  });
});

describe("derived GitHub references", () => {
  it("deduplicates and orders records, replaces references, and clears them with the index", () => {
    const opened = store(":memory:");
    const record = {
      uuid: UUID,
      title: "Zulu",
      tags: [],
      description: "",
      links: [],
      githubRefs: [GITHUB_ITEM, GITHUB_ITEM],
      body: "record text",
    };
    opened.indexDoc(record, 1);
    opened.indexDoc({ ...record, uuid: LINKED, title: "Alpha" }, 1);
    opened.indexDoc(
      { ...record, uuid: "00000000-0000-4000-8000-000000000001", title: "Alpha" },
      1,
    );

    expect(opened.decisionsForGithub(GITHUB_ITEM)).toEqual([
      { uuid: "00000000-0000-4000-8000-000000000001", title: "Alpha" },
      { uuid: LINKED, title: "Alpha" },
      { uuid: UUID, title: "Zulu" },
    ]);

    // An empty replacement also represents losing the decision kind.
    opened.indexDoc({ ...record, githubRefs: [] }, 2);
    opened.unindexDoc(LINKED);
    expect(opened.decisionsForGithub(GITHUB_ITEM)).toEqual([
      { uuid: "00000000-0000-4000-8000-000000000001", title: "Alpha" },
    ]);
    opened.clearDerived();
    expect(opened.decisionsForGithub(GITHUB_ITEM)).toEqual([]);
    opened.indexDoc(record, 1);
    expect(opened.decisionsForGithub(GITHUB_ITEM)).toEqual([
      { uuid: UUID, title: "Zulu" },
    ]);
  });
});

describe("memory similarity discovery", () => {
  it("bounds realistic-vocabulary matches and puts a reworded duplicate first", () => {
    const opened = store(":memory:");
    const memories = [
      ["GitHub CI: read completed job logs before the workflow ends",
        "Any runtime on Linux: gh run view refuses logs during an active workflow; read completed job logs through the jobs REST endpoint."],
      ["Headless runs: gh api graphql queries are denied as brace expansion",
        "Headless Claude delivery runs: use gh REST endpoints to read issue relationships."],
      ["MCP cached write results need the hosted acknowledgement output",
        "Any runtime, headless or interactive: hosted acknowledgement changes durability after the operation returns."],
      ["Tests that release and rebind a port must pick it below the ephemeral range",
        "Vitest suites, any runtime on Linux and macOS: a released port can be taken by a parallel test."],
      ["MCP tool additions: shared contract probes enumerate tools and refusal codes",
        "MCP tool implementation gotcha: integration outputs and failures tests enumerate the whole surface."],
      ["Codex MCP tool filtering uses a per-server enabled_tools allowlist",
        "Codex CLI sessions, headless or interactive: a per-server list can restrict tools offered to reviewer roles."],
      ["MCP search cache: source cuts can suppress reclassification after a code change",
        "Any runtime: unchanged source cuts suppress derived index rebuilds, so repair existing rows without an edit."],
      ["Schema compatibility probes: run the released schema against a candidate inside the review image",
        "Any runtime on Linux: pipe a tar of schema source and a probe into docker run without host mounts."],
    ] as const;
    for (const [index, [title, description]] of memories.entries()) {
      opened.indexDoc({ uuid: `memory-${index}`, title, description, kind: "memory", tags: [], links: [], body: "" }, 1);
    }
    const duplicate = opened.similarMemories(
      "Headless runs: GitHub job logs are readable before the workflow finishes. " +
      "Any runtime on Linux: use the jobs REST endpoint to read completed logs while a workflow is active.", "new");
    expect(duplicate).toHaveLength(5);
    expect(duplicate[0]?.uuid).toBe("memory-0");
    const unrelated = opened.similarMemories(
      "Docker review image lacks git credentials. Any runtime, Linux: the review container cannot authenticate a git push.", "new");
    expect(unrelated.length).toBeLessThanOrEqual(5);
    expect(opened.similarMemories("Platypus wombat", "new")).toEqual([]);
  });

  it("matches titles and descriptions without leaking body-only hits or ordinary pages", () => {
    const opened = store(":memory:");
    const memory = { uuid: UUID, title: "Unrelated", description: "A saved retry fact", kind: "memory" as const,
      tags: [], links: [], body: "" };
    opened.indexDoc(memory, 1);
    opened.indexDoc({ ...memory, uuid: LINKED, description: "", body: "retry" }, 1);
    opened.indexDoc({ ...memory, uuid: "regular", title: "Retry", kind: "regular" }, 1);
    expect(opened.similarMemories("retry", "new")).toEqual([
      { uuid: UUID, title: "Unrelated", description: "A saved retry fact" },
    ]);
    expect(opened.similarMemories("retry", UUID)).toEqual([]);
  });
});

it("a peer's persisted deletion mark overrides replay before its purge runs", () => {
  const opened = store(":memory:");
  opened.commitMemoryOperation("target", "hash", UUID, () => ({
    result: { memory: { uuid: UUID, title: "Deleted title" } }, updates: [],
  }));
  opened.commitMemoryOperation("lookalike", "other-hash", LINKED, () => ({
    result: { memory: { uuid: LINKED }, similar_memories: [{ uuid: UUID, title: "Deleted title" }] }, updates: [],
  }));
  const directory = new Y.Doc();
  deleteDirectoryEntry(directory, UUID);
  opened.appendUpdate(directoryRoom(WORKSPACE), Y.encodeStateAsUpdate(directory), "remote");
  const unexpected = () => { throw new Error("Replay must not execute the operation"); };
  expect(opened.commitMemoryOperation("target", "hash", UUID, unexpected)).toEqual({ status: "deleted", uuid: UUID });
  expect(opened.commitMemoryOperation("lookalike", "other-hash", LINKED, unexpected)).toEqual({
    status: "replayed", result: { memory: { uuid: LINKED }, similar_memories: [] },
  });
  expect(opened.memoryOperation("target")?.result).toBeNull();
  directory.destroy();
});

it("finalization respects deletion marks and cannot put stale look-alikes back", () => {
  const opened = store(":memory:");
  opened.commitMemoryOperation("target", "hash", UUID, () => ({
    result: { memory: { uuid: UUID, title: "Deleted title" } }, updates: [],
  }));
  const other = { memory: { uuid: LINKED }, similar_memories: [{ uuid: UUID, title: "Deleted title" }] };
  opened.commitMemoryOperation("lookalike", "other-hash", LINKED, () => ({ result: other, updates: [] }));
  const directory = new Y.Doc();
  deleteDirectoryEntry(directory, UUID);
  opened.appendUpdate(directoryRoom(WORKSPACE), Y.encodeStateAsUpdate(directory), "remote");
  expect(opened.finalizeMemoryOperation("target", { synced: true })).toEqual({ status: "deleted", uuid: UUID });
  expect(opened.finalizeMemoryOperation("lookalike", { ...other, synced: true })).toEqual({
    status: "finalized", result: { memory: { uuid: LINKED }, similar_memories: [], synced: true },
  });
  expect(opened.memoryOperation("target")?.result).toBeNull();
  deleteDirectoryEntry(directory, LINKED);
  opened.appendUpdate(directoryRoom(WORKSPACE), Y.encodeStateAsUpdate(directory), "remote");
  expect(opened.finalizeMemoryOperation("lookalike", { synced: true })).toEqual({ status: "deleted", uuid: LINKED });
  directory.destroy();
});

it("unchanged memory replay and finalization do not read directory room content", () => {
  const opened = store(":memory:");
  const directory = new Y.Doc();
  directory.getMap("docs").set(UUID, { title: "Existing memory", kind: "memory" });
  opened.appendUpdate(directoryRoom(WORKSPACE), Y.encodeStateAsUpdate(directory), "remote");
  const result = { memory: { uuid: UUID } };
  opened.commitMemoryOperation("stable", "hash", UUID, () => ({ result, updates: [] }));
  opened.finalizeMemoryOperation("stable", {});
  const snapshots = vi.spyOn(opened, "snapshot");
  const tails = vi.spyOn(opened, "updatesAfter");
  for (let check = 0; check < 3; check += 1) {
    expect(opened.commitMemoryOperation("stable", "hash", UUID, () => { throw new Error("Replay must not run"); }))
      .toEqual({ status: "replayed", result });
    expect(opened.finalizeMemoryOperation("stable", {})).toEqual({ status: "finalized", result });
  }
  expect(snapshots).not.toHaveBeenCalled();
  expect(tails).not.toHaveBeenCalled();
  directory.destroy();
});

it("a rolled-back memory operation invalidates learned deletion cache state", () => {
  const opened = store(":memory:");
  opened.commitMemoryOperation("target", "hash", UUID, () => ({
    result: { memory: { uuid: UUID, title: "Deleted title" } }, updates: [],
  }));
  const directory = new Y.Doc();
  deleteDirectoryEntry(directory, UUID);
  opened.appendUpdate(directoryRoom(WORKSPACE), Y.encodeStateAsUpdate(directory), "remote");
  expect(() => opened.commitMemoryOperation("fail", "other-hash", LINKED, () => {
    throw new Error("Abandon this transaction after learning the mark");
  })).toThrow("Abandon this transaction");
  expect(opened.memoryOperation("target")?.deleted).toBe(false);
  expect(opened.commitMemoryOperation("target", "hash", UUID, () => { throw new Error("Never rerun"); }))
    .toEqual({ status: "deleted", uuid: UUID });
  expect(opened.memoryOperation("target")?.result).toBeNull();
  directory.destroy();
});
