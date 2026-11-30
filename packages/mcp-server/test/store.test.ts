/**
 * Three properties of the store that are about the SQLite binding rather than
 * the data model, and that nothing else in the suite would notice losing.
 *
 * 1. **Released files open in place.** A database written by v0.1.0, the
 *    oldest release, opens with its log, snapshot, pending watermark and index
 *    readable. Migrations leave the authoritative log intact.
 * 2. **BLOBs are the bytes handed in**, including when those bytes are a view
 *    into a longer buffer.
 * 3. **All-or-nothing writes.** `node:sqlite` has no `.transaction()` wrapper,
 *    so the store issues BEGIN/COMMIT/ROLLBACK itself. A body that throws
 *    part-way through must leave nothing behind — proven on `indexDoc`, the
 *    longest of the six bodies, by aborting one of its later statements.
 */

import { deleteDirectoryEntry, directoryRoom, getBlocks, getMeta } from "@uberblick/schema";
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { constants, DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import * as Y from "yjs";
import { MirrorStore } from "../src/store.js";
import { WORKSPACE, removeTempDirs, tempDatabasePath } from "./helpers.js";

/**
 * Content of fixtures/v0.1.0.sqlite, written by v0.1.0's own MirrorStore so
 * opening it runs every released migration. To rebuild: `git archive v0.1.0`
 * into an empty directory outside the repository, `mise trust && mise run
 * install` there, then run a tsx script in its packages/mcp-server that opens
 * `new MirrorStore(path, WORKSPACE)` and writes this document with v0.1.0's
 * schema helpers: a remote snapshot compacted through seq 1, a local tail at
 * seq 2, and `indexDoc` at cuts (2, 7) with tag `legacy` and a link to `linked`.
 */
const LEGACY = {
  uuid: "3f2b0a6c-8b1e-4a55-9c47-0d5d1e6b7a90",
  linked: "9a1c7d2e-4f60-4b18-8f3a-2c5e9b0d6c11",
  title: "Written by v0.1.0",
  description: "Seeded through the first release's store",
  blocks: ["seeded by the first release", "appended after the snapshot"],
} as const;

const FIXTURE = join(
  fileURLToPath(new URL("./fixtures/", import.meta.url)),
  "v0.1.0.sqlite",
);

const GITHUB_ITEM = "uberblick-ai/uberblick-2#1125";
const OTHER_GITHUB_ITEM = "uberblick-ai/uberblick-2#1135";

const stores: MirrorStore[] = [];

function store(databasePath: string): MirrorStore {
  const opened = new MirrorStore(databasePath, WORKSPACE);
  stores.push(opened);
  return opened;
}

/** The fixture, copied somewhere writable — opening it is a write. */
function legacyDatabase(): string {
  const path = tempDatabasePath();
  copyFileSync(FIXTURE, path);
  return path;
}

/** The authoritative rows, which no migration may rewrite. */
function logRows(databasePath: string): unknown[] {
  const db = new DatabaseSync(databasePath);
  try {
    return ["updates", "snapshots", "pending_rooms"].map((table) =>
      db.prepare(`SELECT * FROM ${table} ORDER BY 1`).all());
  } finally {
    db.close();
  }
}

afterEach(() => {
  for (const opened of stores.splice(0)) {
    opened.close();
  }
  removeTempDirs();
});

describe("durable memory operation replay", () => {
  it("discovers a peer's compacted deletion after caching an earlier directory cut", () => {
    const path = tempDatabasePath();
    const opened = store(path);
    const peer = store(path);
    opened.commitMemoryOperation("target", "input-hash", LEGACY.uuid, () => ({
      result: { memory: { uuid: LEGACY.uuid, title: "Deleted title" } }, updates: [],
    }));
    const directory = new Y.Doc();
    deleteDirectoryEntry(directory, LEGACY.uuid);
    const room = directoryRoom(WORKSPACE);
    const state = Y.encodeStateAsUpdate(directory);
    const seq = peer.appendUpdate(room, state, "remote");
    expect(peer.compact(room, state, seq)).toBe(true);
    expect(opened.finalizeMemoryOperation("target", { synced: true })).toEqual({ status: "deleted", uuid: LEGACY.uuid });
    expect(opened.memoryOperation("target")?.result).toBeNull();
    directory.destroy();
  });

  it("keeps the first finalized public acknowledgement across connections and restart", () => {
    const path = tempDatabasePath();
    const opened = store(path);
    const peer = store(path);
    const result = { memory: { uuid: LEGACY.uuid, title: "Remembered" }, similar_memories: [],
      synced: false, rooms: [{ room: "memory", synced: false }], hub: { status: "connecting" } };
    opened.commitMemoryOperation("finalized", "input-hash", LEGACY.uuid, () => ({ result, updates: [] }));
    const durability = { synced: true, rooms: [{ room: "memory", synced: true }], hub: { status: "connected" } };
    const finalized = { ...result, ...durability };
    expect(opened.finalizeMemoryOperation("finalized", durability)).toEqual({ status: "finalized", result: finalized });
    expect(peer.finalizeMemoryOperation("finalized", { synced: false, hub: { status: "hub-down" } })).toEqual({ status: "finalized", result: finalized });
    opened.close();
    peer.close();
    const restarted = store(path);
    expect(restarted.finalizeMemoryOperation("finalized", {})).toEqual({ status: "finalized", result: finalized });
    expect(restarted.commitMemoryOperation("finalized", "input-hash", LEGACY.uuid, () => {
      throw new Error("A retry must not execute");
    })).toEqual({ status: "replayed", result: finalized });
  });

  it("commits room rows and the replay result together, then suppresses retries across connections and restart", () => {
    const path = tempDatabasePath();
    const opened = store(path);
    const peer = store(path);
    const room = `${WORKSPACE}/${LEGACY.uuid}`;
    const doc = new Y.Doc();
    doc.getText("memory").insert(0, "remembered text");
    const result = { memory: { uuid: LEGACY.uuid, title: "Remembered", text: "remembered text" }, similar_memories: [] };
    let calls = 0;
    const published: unknown[] = [];
    opened.onAppend(() => published.push(peer.memoryOperation("create")?.result));
    const write = () => {
      calls += 1;
      return { result, updates: [{ room, payload: Y.encodeStateAsUpdate(doc) }] };
    };
    expect(opened.commitMemoryOperation("create", "input-sha256", LEGACY.uuid, write)).toEqual({ status: "committed", result });
    expect(opened.pendingRooms()).toEqual([{ room, seq: 1 }]);
    expect(published).toEqual([result]);
    expect(peer.commitMemoryOperation("create", "input-sha256", "unused-random-create-id", write)).toEqual({ status: "replayed", result });
    expect(peer.commitMemoryOperation("create", "different-input", LEGACY.uuid, write)).toEqual({ status: "conflict", uuid: LEGACY.uuid });
    opened.close();
    peer.close();
    const restarted = store(path);
    expect(restarted.commitMemoryOperation("create", "input-sha256", LEGACY.uuid, write)).toEqual({ status: "replayed", result });
    expect(restarted.updateCount(room)).toBe(1);
    expect(calls).toBe(1);
    const recovered = new Y.Doc();
    Y.applyUpdate(recovered, restarted.memoryOperationRoom(room)!);
    expect(recovered.getText("memory").toString()).toBe("remembered text");
    recovered.destroy();
    doc.destroy();
  });

  it("rolls back every staged room when recording the operation fails", () => {
    const path = tempDatabasePath();
    const opened = store(path);
    const inspector = new DatabaseSync(path);
    inspector.exec("CREATE TRIGGER reject_memory_operation BEFORE INSERT ON memory_operations BEGIN SELECT RAISE(ABORT, 'record refused'); END");
    const doc = new Y.Doc();
    doc.getText("memory").insert(0, "must not survive");
    const update = Y.encodeStateAsUpdate(doc);
    const room = `${WORKSPACE}/${LEGACY.uuid}`;
    try {
      expect(() => opened.commitMemoryOperation("failed", "input-sha256", LEGACY.uuid, () => ({
        result: { memory: { uuid: LEGACY.uuid } },
        updates: [{ room, payload: update }, { room: "directory", payload: update }],
      }))).toThrow("record refused");
      expect(opened.memoryOperation("failed")).toBeNull();
      expect(opened.updateCount(room)).toBe(0);
      expect(opened.updateCount("directory")).toBe(0);
      expect(opened.pendingRooms()).toEqual([]);
    } finally {
      inspector.close();
      doc.destroy();
    }
  });

  it("purges cached target content and look-alikes while retaining content-free replay refusal after restart", () => {
    const path = tempDatabasePath();
    const opened = store(path);
    const room = `${WORKSPACE}/${LEGACY.uuid}`;
    const result = { memory: { uuid: LEGACY.uuid, title: "Sensitive title", text: "Sensitive body" }, similar_memories: [] };
    opened.commitMemoryOperation("created", "create-hash", LEGACY.uuid, () => ({ result, updates: [] }));
    opened.commitMemoryOperation("archived", "archive-hash", LEGACY.uuid, () => ({ result: { uuid: LEGACY.uuid, title: "Sensitive title" }, updates: [] }));
    const other = { memory: { uuid: LEGACY.linked }, similar_memories: [
      { uuid: LEGACY.uuid, title: "Sensitive title", description: "Sensitive description" },
      { uuid: "surviving-similar", title: "Other title" },
    ] };
    opened.commitMemoryOperation("other", "other-hash", LEGACY.linked, () => ({ result: other, updates: [] }));
    opened.purgeDoc(room, LEGACY.uuid);
    opened.close();
    const restarted = store(path);
    const unexpected = () => { throw new Error("A retry must never execute"); };
    expect(restarted.commitMemoryOperation("created", "create-hash", "new-uuid", unexpected)).toEqual({ status: "deleted", uuid: LEGACY.uuid });
    expect(restarted.commitMemoryOperation("archived", "different-input", LEGACY.uuid, unexpected)).toEqual({ status: "deleted", uuid: LEGACY.uuid });
    expect(restarted.commitMemoryOperation("other", "other-hash", LEGACY.linked, unexpected)).toEqual({
      status: "replayed", result: { ...other, similar_memories: [{ uuid: "surviving-similar", title: "Other title" }] },
    });
    const inspector = new DatabaseSync(path);
    try {
      const rows = inspector.prepare("SELECT * FROM memory_operations").all();
      expect(JSON.stringify(rows)).not.toContain("Sensitive");
      expect(restarted.memoryOperation("created")).toEqual({ inputHash: "create-hash", uuid: LEGACY.uuid, deleted: true, result: null });
      expect(inspector.prepare("SELECT * FROM memory_operation_similarities WHERE uuid = ?").all(LEGACY.uuid)).toEqual([]);
    } finally { inspector.close(); }
  });
});

it("refuses an older peer's snapshot and prune transaction while authored rows are pending", () => {
  const path = tempDatabasePath();
  const opened = store(path);
  const room = `${WORKSPACE}/pending-origin`;
  const doc = new Y.Doc();
  const peer = new DatabaseSync(path);
  try {
    doc.getText("text").insert(0, "already acknowledged");
    const first = opened.appendUpdate(room, Y.encodeStateAsUpdate(doc), "remote");
    expect(opened.compact(room, Y.encodeStateAsUpdate(doc), first)).toBe(true);
    const before = Y.encodeStateVector(doc);
    doc.getText("text").insert(doc.getText("text").length, " and offline");
    const metadata = {
      updateId: "pending-update", credentialId: "writing-credential",
      surface: { kind: "mcp", name: "Test client" },
    };
    const pending = opened.appendUpdate(room, Y.encodeStateAsUpdate(doc, before), "local", undefined, metadata);
    expect(opened.compact(room, Y.encodeStateAsUpdate(doc), pending)).toBe(false);

    peer.exec("BEGIN");
    expect(() => {
      peer.prepare("INSERT INTO snapshots (room, state, through_seq, updated_at) VALUES (?, ?, ?, ?) " +
        "ON CONFLICT (room) DO UPDATE SET state = excluded.state, through_seq = excluded.through_seq, " +
        "updated_at = excluded.updated_at WHERE snapshots.through_seq < excluded.through_seq")
        .run(room, Y.encodeStateAsUpdate(doc), pending, Date.now());
      peer.prepare("DELETE FROM updates WHERE room = ? AND seq <= ?").run(room, pending);
    }).toThrow(/pending updates must retain their origin/);
    peer.exec("ROLLBACK");
    expect(opened.readSince(room, 0).snapshot?.throughSeq).toBe(first);
    expect(opened.readSince(room, first).updates).toEqual([
      { seq: pending, payload: Y.encodeStateAsUpdate(doc, before), metadata },
    ]);
    expect(opened.pendingRooms()).toEqual([{ room, seq: pending }]);
  } finally {
    if (peer.isTransaction) peer.exec("ROLLBACK");
    peer.close();
    doc.destroy();
  }
});

describe("the acknowledged sync prefix", () => {
  it("survives restart without merging pending changes or rewriting their bytes and metadata", () => {
    const databasePath = tempDatabasePath();
    const opened = store(databasePath);
    const room = `${WORKSPACE}/partial-acknowledgement`;
    const source = new Y.Doc();
    const acknowledged = new Y.Doc();
    try {
      const text = source.getText("text");
      text.insert(0, "stored snapshot");
      const base = opened.appendUpdate(room, Y.encodeStateAsUpdate(source), "remote");
      expect(opened.compact(room, Y.encodeStateAsUpdate(source), base)).toBe(true);
      let before = Y.encodeStateVector(source);
      text.insert(text.length, " and acknowledged");
      const accepted = opened.appendUpdate(room, Y.encodeStateAsUpdate(source, before), "local", undefined, {
        updateId: "accepted-update", credentialId: "first-credential", surface: { kind: "browser", name: "browser" },
      });
      before = Y.encodeStateVector(source);
      source.transact(() => { text.delete(0, text.length); text.insert(0, "pending replacement"); });
      const payload = Y.encodeStateAsUpdate(source, before);
      const metadata = {
        updateId: "still-pending", credentialId: "second-credential", surface: { kind: "mcp", name: "Test client" },
      };
      const pending = opened.appendUpdate(room, payload, "local", undefined, metadata);
      const rows = opened.updatesAfter(room, 0);
      opened.acknowledgeSync(room, accepted);
      opened.close();

      const reopened = store(databasePath);
      const slice = reopened.readForSync(room, 0);
      expect(slice.snapshot?.throughSeq).toBe(accepted);
      expect(slice.updates).toEqual([{ seq: pending, payload, metadata }]);
      Y.applyUpdate(acknowledged, slice.snapshot?.state as Uint8Array);
      expect(acknowledged.getText("text").toString()).toBe("stored snapshot and acknowledged");
      Y.applyUpdate(acknowledged, slice.updates[0]?.payload as Uint8Array);
      expect(acknowledged.getText("text").toString()).toBe("pending replacement");
      expect(reopened.updatesAfter(room, 0)).toEqual(rows);
      expect(reopened.pendingRooms()).toEqual([{ room, seq: pending }]);
      expect(reopened.compact(room, Y.encodeStateAsUpdate(source), pending)).toBe(false);
    } finally { source.destroy(); acknowledged.destroy(); }
  });

  it("keeps the newest peer acknowledgement while leaving later peer writes pending", () => {
    const databasePath = tempDatabasePath();
    const slow = store(databasePath);
    const fast = store(databasePath);
    const room = `${WORKSPACE}/peer-acknowledgement`;
    const source = new Y.Doc();
    const prefix = new Y.Doc();
    try {
      const rows = ["first", "second", "third", "pending"].map((name, index) => {
        const before = Y.encodeStateVector(source);
        source.getMap("values").set(name, index);
        const payload = Y.encodeStateAsUpdate(source, before);
        const metadata = {
          updateId: name, credentialId: "credential", surface: { kind: "mcp", name: "Test client" },
        };
        const seq = (index % 2 === 0 ? slow : fast).appendUpdate(room, payload, "local", undefined, metadata);
        return { seq, payload, metadata };
      });
      slow.acknowledgeSync(room, rows[0]!.seq);
      fast.acknowledgeSync(room, rows[2]!.seq);
      slow.acknowledgeSync(room, rows[1]!.seq);
      slow.clearPending(room, rows[2]!.seq);
      const slice = slow.readForSync(room, 0);
      expect(slice.snapshot?.throughSeq).toBe(rows[2]!.seq);
      expect(fast.readForSync(room, 0)).toEqual(slice);
      expect(slice.updates).toEqual([rows[3]]);
      Y.applyUpdate(prefix, slice.snapshot?.state as Uint8Array);
      expect(Object.fromEntries(prefix.getMap("values"))).toEqual({ first: 0, second: 1, third: 2 });
      expect(fast.updatesAfter(room, 0)).toEqual(rows);
      expect(fast.pendingRooms()).toEqual([{ room, seq: rows[3]!.seq }]);
      slow.close();
      fast.close();
      expect(store(databasePath).readForSync(room, 0)).toEqual(slice);
    } finally { source.destroy(); prefix.destroy(); }
  });
});

it("re-purges peer index rows without scanning unrelated FTS content for absent copies", () => {
  const opened = store(tempDatabasePath());
  const room = `${WORKSPACE}/deleted`;
  const indexed = {
    uuid: "deleted", title: "Private", description: "", body: "secret",
    tags: [], links: [],
  };
  opened.indexDoc({ ...indexed, uuid: "survivor", title: "Survivor" }, 1);
  opened.indexDoc(indexed, 1);
  opened.purgeDoc(room, indexed.uuid);
  // A stale process may rebuild only the disposable index, without a new log row.
  opened.indexDoc(indexed, 1);
  opened.purgeDoc(room, indexed.uuid);
  const db = (opened as unknown as { db: DatabaseSync }).db;
  expect(db.prepare("SELECT uuid FROM docs_fts").all()).toEqual([{ uuid: "survivor" }]);
  db.setAuthorizer((action, table) =>
    action === constants.SQLITE_READ && table?.startsWith("docs_fts")
      ? constants.SQLITE_DENY : constants.SQLITE_OK,
  );
  try {
    for (let pass = 0; pass < 50; pass++) opened.purgeDoc(room, indexed.uuid);
  } finally {
    db.setAuthorizer(null);
  }
  expect(opened.search("secret", 10).map(hit => hit.uuid)).toEqual(["survivor"]);
});

it("removes fragment text left by an older peer's purge without repeatedly scanning or locking absent copies", () => {
  const path = tempDatabasePath();
  const opened = store(path);
  const room = `${WORKSPACE}/deleted`;
  const indexed = {
    uuid: "deleted", title: "Private workspace", description: "Private description", body: "secret",
    tags: ["private"], tagNames: ["Private tag"], links: [],
  };
  opened.indexDoc({ ...indexed, uuid: "survivor", title: "Survivor" }, 1);
  // Prime the absent-copy check before another connection changes the file.
  opened.purgeDoc(room, indexed.uuid);
  opened.indexDoc(indexed, 1);
  const peer = new DatabaseSync(path);
  const db = (opened as unknown as { db: DatabaseSync }).db;
  try {
    // Replay the older store's purge, which cannot know the fragment table.
    peer.exec("BEGIN IMMEDIATE");
    for (const [table, key, value] of [
      ["docs_fts", "uuid", indexed.uuid], ["doc_tags", "uuid", indexed.uuid],
      ["doc_links", "source", indexed.uuid], ["decision_github_refs", "source", indexed.uuid],
      ["doc_index", "uuid", indexed.uuid], ["doc_index_seq", "uuid", indexed.uuid],
      ["updates", "room", room], ["snapshots", "room", room], ["pending_rooms", "room", room],
    ] as const) {
      peer.prepare(`DELETE FROM ${table} WHERE ${key} = ?`).run(value);
    }
    peer.exec("COMMIT");
    expect(peer.prepare("SELECT title, body, description, tag_names FROM docs_fragment_fts WHERE uuid = ?").get(indexed.uuid))
      .toEqual({ title: indexed.title, body: indexed.body, description: indexed.description, tag_names: "Private tag" });

    db.setAuthorizer((action, table) => action === constants.SQLITE_DELETE && table === "docs_fragment_fts"
      ? constants.SQLITE_DENY : constants.SQLITE_OK);
    try {
      expect(() => opened.purgeDoc(room, indexed.uuid)).toThrow();
    } finally {
      db.setAuthorizer(null);
    }
    expect(peer.prepare("SELECT uuid FROM docs_fragment_fts WHERE uuid = ?").get(indexed.uuid))
      .toEqual({ uuid: indexed.uuid });
    opened.purgeDoc(room, indexed.uuid);
    expect(peer.prepare("SELECT uuid FROM docs_fragment_fts").all()).toEqual([{ uuid: "survivor" }]);

    // An unrelated writer must not make an absent-copy check take a write lock.
    peer.prepare("UPDATE doc_index SET title = title WHERE uuid = ?").run("survivor");
    peer.exec("BEGIN IMMEDIATE");
    opened.purgeDoc(room, indexed.uuid);
    db.setAuthorizer((action, table) =>
      action === constants.SQLITE_READ && (table?.startsWith("docs_fts") || table?.startsWith("docs_fragment_fts"))
        ? constants.SQLITE_DENY : constants.SQLITE_OK,
    );
    try {
      for (let pass = 0; pass < 50; pass++) opened.purgeDoc(room, indexed.uuid);
    } finally {
      db.setAuthorizer(null);
      peer.exec("ROLLBACK");
    }
    expect(opened.searchUuids("survi")).toEqual(["survivor"]);
    opened.close();
    expect(store(path).searchUuids("survi")).toEqual(["survivor"]);
  } finally {
    peer.close();
  }
});

describe("a database written by v0.1.0", () => {
  it("opens with its log, snapshot, pending watermark and index intact", () => {
    const databasePath = legacyDatabase();
    const before = logRows(databasePath);
    const opened = store(databasePath);
    expect(logRows(databasePath)).toEqual(before);
    const room = `${WORKSPACE}/${LEGACY.uuid}`;

    // Replay both fixture BLOB columns as Yjs v1: snapshot, then live tail.
    const slice = opened.readSince(room, 0);
    expect(slice.snapshot?.throughSeq).toBe(1);
    expect(slice.updates.map((entry) => entry.seq)).toEqual([2]);

    const doc = new Y.Doc();
    Y.applyUpdate(doc, slice.snapshot?.state as Uint8Array);
    for (const entry of slice.updates) {
      Y.applyUpdate(doc, entry.payload);
    }
    expect(getBlocks(doc).map((block) => block.text)).toEqual(LEGACY.blocks);
    expect(getMeta(doc).title).toBe(LEGACY.title);

    // Rows written before the search and fragment index migrations stay searchable.
    expect(opened.pendingRooms()).toEqual([{ room, seq: 2 }]);
    expect(opened.search("release", 10)).toEqual([
      {
        uuid: LEGACY.uuid,
        title: LEGACY.title,
        kind: "regular",
        tags: ["legacy"],
        description: LEGACY.description,
        snippet: expect.stringContaining("first release"),
      },
    ]);
    expect(opened.searchUuids("snapsho")).toEqual([LEGACY.uuid]);
    expect(opened.backlinks(LEGACY.linked)).toEqual([
      { uuid: LEGACY.uuid, title: LEGACY.title, description: LEGACY.description },
    ]);
  });
});

describe("last hub acknowledgement time", () => {
  it("is absent in fresh and historical replicas, and survives reopening", () => {
    expect(store(legacyDatabase()).readLastSync()).toBeNull();
    const databasePath = tempDatabasePath();
    const opened = store(databasePath);
    expect(opened.readLastSync()).toBeNull();

    const timestamp = Date.parse("2026-10-05T19:58:12.987Z");
    opened.recordLastSync(timestamp);
    opened.close();
    expect(store(databasePath).readLastSync()).toBe(timestamp);
  });

  it("refuses older readings committed after newer ones on another connection", () => {
    const databasePath = tempDatabasePath();
    const slow = store(databasePath);
    const fast = store(databasePath);
    const older = Date.parse("2026-10-05T19:58:12Z");
    const newer = older + 5_000;

    fast.recordLastSync(newer);
    slow.recordLastSync(older);
    expect(slow.readLastSync()).toBe(newer);
    expect(fast.readLastSync()).toBe(newer);

    // A clock that stays behind the shared value remains unable to regress it.
    fast.recordLastSync(older - 60_000);
    slow.recordLastSync(newer);
    expect(fast.readLastSync()).toBe(newer);
    slow.recordLastSync(newer + 1);
    expect(fast.readLastSync()).toBe(newer + 1);
  });

  it("reports invalid metadata without making the replica log unusable", () => {
    const databasePath = tempDatabasePath();
    const opened = store(databasePath);
    const saboteur = new DatabaseSync(databasePath);
    saboteur
      .prepare("INSERT INTO meta (key, value) VALUES ('last_sync_at', ?)")
      .run("invalid timestamp");
    saboteur.close();

    expect(() => opened.readLastSync()).toThrow(/invalid last_sync_at/);
    const seq = opened.appendUpdate("a-room", new Uint8Array([1]), "local");
    expect(opened.pendingRooms()).toEqual([{ room: "a-room", seq }]);
  });
});


describe("a transaction body that throws", () => {
  it("leaves none of its earlier statements behind", () => {
    const databasePath = tempDatabasePath();
    const opened = store(databasePath);
    opened.indexDoc(
      {
        uuid: LEGACY.uuid,
        title: "before",
        tags: ["kept"],
        description: "",
        links: [],
        githubRefs: [GITHUB_ITEM],
        body: "the indexed body",
      },
      1,
    );

    // Abort at the GitHub reference statement, after the other rows and the
    // deletion of the old reference have been offered in the transaction.
    const saboteur = new DatabaseSync(databasePath);
    saboteur.exec(
      "CREATE TRIGGER refuse_links BEFORE INSERT ON decision_github_refs " +
        "BEGIN SELECT RAISE(ABORT, 'no reindexing today'); END",
    );
    saboteur.close();

    expect(() =>
      opened.indexDoc(
        {
          uuid: LEGACY.uuid,
          title: "after",
          tags: ["replaced"],
          description: "",
          links: [LEGACY.linked],
          githubRefs: [OTHER_GITHUB_ITEM],
          body: "a different body",
        },
        2,
      ),
    ).toThrow(/no reindexing today/);

    // Nothing from the failed attempt survives — not the title, not the tags,
    // not either kind of link, not the FTS row, not its generation marker.
    expect(opened.search("body", 10)).toEqual([
      {
        uuid: LEGACY.uuid,
        title: "before",
        kind: "regular",
        tags: ["kept"],
        description: null,
        snippet: expect.stringContaining("indexed body"),
      },
    ]);
    expect(opened.search("different", 10)).toEqual([]);
    expect(opened.backlinks(LEGACY.linked)).toEqual([]);
    expect(opened.decisionsForGithub(GITHUB_ITEM)).toEqual([
      { uuid: LEGACY.uuid, title: "before" },
    ]);
    expect(opened.decisionsForGithub(OTHER_GITHUB_ITEM)).toEqual([]);

    const inspector = new DatabaseSync(databasePath);
    expect(
      inspector
        .prepare("SELECT indexed_through_seq FROM doc_index_seq WHERE uuid = ?")
        .get(LEGACY.uuid),
    ).toEqual({ indexed_through_seq: 1 });
    inspector.close();
  });
});

describe("derived index sequencing", () => {
  it("refuses an older derivation that commits after a newer one", () => {
    const databasePath = tempDatabasePath();
    const slow = store(databasePath);
    const fast = store(databasePath);
    const older = {
      uuid: LEGACY.uuid,
      title: "Older derivation",
      tags: ["old"],
      description: "",
      links: [],
      githubRefs: [OTHER_GITHUB_ITEM],
      body: "stateBravo",
    };

    // `slow` derived these rows first. It offers them only after the other
    // connection has committed a derivation from the newer log cut — the store
    // boundary of the two-process interleaving, with no timing guess in the
    // test.
    fast.indexDoc(
      {
        uuid: LEGACY.uuid,
        title: "Newer derivation",
        tags: ["new"],
        description: "",
        links: [LEGACY.linked],
        githubRefs: [GITHUB_ITEM],
        body: "stateCharlie",
      },
      2,
    );
    slow.indexDoc(older, 1);

    expect(slow.search("stateBravo", 10)).toEqual([]);
    expect(slow.search("stateCharlie", 10)).toEqual([
      expect.objectContaining({
        title: "Newer derivation",
        tags: ["new"],
      }),
    ]);
    expect(slow.backlinks(LEGACY.linked)).toEqual([
      {
        uuid: LEGACY.uuid,
        title: "Newer derivation",
        description: null,
      },
    ]);
    expect(slow.decisionsForGithub(GITHUB_ITEM)).toEqual([
      { uuid: LEGACY.uuid, title: "Newer derivation" },
    ]);
    expect(slow.decisionsForGithub(OTHER_GITHUB_ITEM)).toEqual([]);
  });
});

describe("derived GitHub references", () => {


  it("re-derives pre-change rows once at their existing cuts without admitting older cuts", () => {
    const databasePath = legacyDatabase();
    const opened = store(databasePath);
    const record = {
      uuid: LEGACY.uuid,
      title: LEGACY.title,
      tags: ["legacy"],
      description: LEGACY.description,
      links: [LEGACY.linked],
      githubRefs: [GITHUB_ITEM],
      body: LEGACY.blocks.join("\n"),
    };
    expect(opened.decisionsForGithub(GITHUB_ITEM)).toEqual([]);
    opened.indexDoc({ ...record, title: "Older document" }, 1, 7);
    opened.indexDoc({ ...record, title: "Older catalog" }, 2, 6);
    expect(opened.decisionsForGithub(GITHUB_ITEM)).toEqual([]);
    expect(opened.search("release", 10)[0]?.title).toBe(LEGACY.title);

    // No document or catalog edit is needed: the migration permits one equal
    // cut and marks the derivation complete only with the new rows committed.
    opened.indexDoc(record, 2, 7);
    expect(opened.decisionsForGithub(GITHUB_ITEM)).toEqual([
      { uuid: LEGACY.uuid, title: LEGACY.title },
    ]);
    opened.indexDoc({ ...record, githubRefs: [] }, 2, 7);
    opened.close();
    const reopened = store(databasePath);
    reopened.indexDoc({ ...record, githubRefs: [] }, 2, 7);
    expect(reopened.decisionsForGithub(GITHUB_ITEM)).toEqual([
      { uuid: LEGACY.uuid, title: LEGACY.title },
    ]);
  });
});
