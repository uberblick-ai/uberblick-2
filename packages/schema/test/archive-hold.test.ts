import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  archiveDocument,
  deleteDirectoryEntry,
  enforceDeletedDirectoryEntries,
  enforceDirectoryArchives,
  getDirectoryEntry,
  getDirectoryMap,
  initDoc,
  isDirectoryEntryArchived,
  listDirectory,
  repairDirectoryStub,
  restoreDirectoryEntry,
  setKind,
  setMemoryRuntime,
  setStatus,
  setTitle,
  upsertDirectoryEntry,
} from "../src/index.js";

const UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RECORD = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const clock = { now: 100, changedAt: null, coarsenessMs: 1_000 };
const orders = [
  { writerId: 298595204, peerId: 529468268 },
  { writerId: 529468268, peerId: 298595204 },
];
type Kind = "regular" | "decision" | "memory";

function make(clientID: number): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  return doc;
}

/** The hub applies and garbage-collects updates without enforcing the hold. */
function send(source: Y.Doc, target: Y.Doc, current = false): void {
  Y.applyUpdate(target, Y.encodeStateAsUpdate(source, Y.encodeStateVector(target)));
  if (current) enforceDirectoryArchives(target);
}

/** Drain the real Yjs state exchanges, including writes produced by receivers. */
function settle(hub: Y.Doc, current: Y.Doc[]): void {
  for (let round = 0; round < 12; round += 1) {
    const before = Y.encodeStateAsUpdate(hub);
    for (const copy of current) send(copy, hub);
    for (const copy of current) send(hub, copy, true);
    for (const copy of current) send(copy, hub);
    if (Buffer.from(Y.encodeStateAsUpdate(hub)).equals(Buffer.from(before))) {
      for (const copy of current) send(hub, copy, true);
      return;
    }
  }
  throw new Error("Archive projection did not settle after twelve exchanges");
}

function expectSettled(hub: Y.Doc, current: Y.Doc[]): void {
  let localWrites = 0;
  const onUpdate = (_update: Uint8Array, _origin: unknown, _doc: Y.Doc, transaction: Y.Transaction): void => {
    if (transaction.local) localWrites += 1;
  };
  for (const copy of current) copy.on("update", onUpdate);
  try {
    settle(hub, current);
    settle(hub, current);
    expect(localWrites).toBe(0);
  } finally {
    for (const copy of current) copy.off("update", onUpdate);
  }
}

function seed(directory: Y.Doc, document: Y.Doc, kind: Kind): string[] {
  initDoc(document, { uuid: UUID, title: "Initial title", description: "Initial purpose" });
  if (kind !== "regular") setKind(document, kind);
  if (kind === "decision") setStatus(document, "open");
  repairDirectoryStub(document, directory, UUID, { ...clock, changedAt: 10 });
  if (kind !== "decision") return [UUID];
  upsertDirectoryEntry(directory, {
    uuid: RECORD, title: "Later answer", kind: "decision", topic: UUID,
    supersedes: UUID, status: "open",
  });
  return [UUID, RECORD];
}

function expectArchived(copies: Y.Doc[], uuids: string[]): void {
  for (const copy of copies) {
    for (const uuid of uuids) {
      expect(getDirectoryEntry(copy, uuid)?.deleted).toBe(true);
      expect(getDirectoryMap(copy).get(uuid)).toMatchObject({ deleted: true });
      expect(isDirectoryEntryArchived(copy, uuid)).toBe(true);
    }
    expect(listDirectory(copy)).toEqual([]);
  }
}

describe("directory archive hold", () => {
  for (const { writerId, peerId } of orders) {
    it.each([false, true])(`holds the rename/repair trace for ${writerId}/${peerId}, disconnect=%s`, (disconnect) => {
      const writer = make(writerId);
      const peer = make(peerId);
      const hub = make(900);
      const fresh = make(901);
      const writerDocument = make(902);
      const peerDocument = make(903);
      const sidebar = make(904);
      try {
        seed(writer, writerDocument, "regular");
        send(writer, peer);
        send(writer, hub);
        send(writerDocument, peerDocument);

        setTitle(writerDocument, "Renamed title");
        repairDirectoryStub(writerDocument, writer, UUID, { ...clock, changedAt: 200 });
        // Only the document-room rename reaches the serving replica. Its
        // directory repair still descends from the initial directory entry.
        send(writerDocument, peerDocument);
        repairDirectoryStub(peerDocument, peer, UUID, clock);
        send(writer, hub);
        send(peer, hub);

        archiveDocument(writer, sidebar, UUID);
        send(writer, hub);
        // Receipt is the acknowledgement boundary: the writer need not read
        // the competing repair or publish another write after this point.
        const connected = disconnect ? [peer] : [writer, peer];
        settle(hub, connected);
        expectArchived([hub, ...connected], [UUID]);
        if (disconnect) send(hub, writer, true);
        send(hub, fresh, true);
        expectArchived([writer, peer, hub, fresh], [UUID]);
        expect(getDirectoryEntry(fresh, UUID)?.title).toBe("Renamed title");
        expectSettled(hub, [writer, peer, fresh]);
      } finally {
        for (const doc of [writer, peer, hub, fresh, writerDocument, peerDocument, sidebar]) doc.destroy();
      }
    });
  }

  const concurrentCases = (["regular", "decision", "memory"] as const).flatMap((kind) =>
    (["repair", "rename", "retag", "description"] as const).flatMap((write) =>
      orders.map((order) => ({ kind, write, ...order }))));

  it.each(concurrentCases)("holds $kind archives against an unseen $write from $peerId", ({ kind, write, writerId, peerId }) => {
    const writer = make(writerId);
    const peer = make(peerId);
    const hub = make(910);
    const fresh = make(911);
    const document = make(912);
    const sidebar = make(913);
    try {
      const targets = seed(writer, document, kind);
      send(writer, peer);
      send(writer, hub);
      archiveDocument(writer, sidebar, UUID);
      if (write === "repair") {
        setTitle(document, "Repaired title");
        repairDirectoryStub(document, peer, UUID, clock);
      } else {
        upsertDirectoryEntry(peer, {
          uuid: UUID,
          title: write === "rename" ? "Renamed title" : "Initial title",
          ...(write === "retag" ? { tags: ["changed"] } : {}),
          ...(write === "description" ? { description: "Changed purpose" } : {}),
        });
      }
      send(peer, hub);
      send(writer, hub);
      settle(hub, [writer, peer]);
      send(hub, fresh, true);
      expectArchived([writer, peer, hub, fresh], targets);
      expectSettled(hub, [writer, peer, fresh]);
    } finally {
      for (const doc of [writer, peer, hub, fresh, document, sidebar]) doc.destroy();
    }
  });

  it.each(["regular", "decision", "memory"] as const)("restores an observed held $kind archive on every copy", (kind) => {
    const writer = make(1);
    const peer = make(2);
    const hub = make(920);
    const fresh = make(921);
    const document = make(922);
    const sidebar = make(923);
    try {
      const targets = seed(writer, document, kind);
      send(writer, peer);
      archiveDocument(writer, sidebar, UUID);
      upsertDirectoryEntry(peer, { uuid: UUID, title: "Concurrent title" });
      settle(hub, [writer, peer]);
      expectArchived([writer, peer, hub], targets);
      expect(restoreDirectoryEntry(peer, UUID)).toEqual(targets);
      settle(hub, [writer, peer]);
      send(hub, fresh, true);
      for (const copy of [writer, peer, hub, fresh]) {
        for (const uuid of targets) {
          expect(isDirectoryEntryArchived(copy, uuid)).toBe(false);
          expect(getDirectoryEntry(copy, uuid)?.deleted).toBeUndefined();
        }
        expect(listDirectory(copy)).toHaveLength(targets.length);
      }
      expectSettled(hub, [writer, peer, fresh]);
    } finally {
      for (const doc of [writer, peer, hub, fresh, document, sidebar]) doc.destroy();
    }
  });

  it.each(orders)("keeps a concurrent new archive protected after a current Restore from $peerId", ({ writerId, peerId }) => {
    const writer = make(writerId);
    const peer = make(peerId);
    const hub = make(930);
    const fresh = make(931);
    const document = make(932);
    const sidebar = make(933);
    try {
      seed(writer, document, "regular");
      archiveDocument(writer, sidebar, UUID);
      send(writer, peer);
      restoreDirectoryEntry(peer, UUID);
      archiveDocument(writer, sidebar, UUID);
      settle(hub, [writer, peer]);
      send(hub, fresh, true);
      expectArchived([writer, peer, hub, fresh], [UUID]);
      upsertDirectoryEntry(peer, { uuid: UUID, title: "Later cache" });
      settle(hub, [writer, peer, fresh]);
      expectArchived([writer, peer, hub, fresh], [UUID]);
      expectSettled(hub, [writer, peer, fresh]);
    } finally {
      for (const doc of [writer, peer, hub, fresh, document, sidebar]) doc.destroy();
    }
  });

  it("keeps a new archive when concurrent Restore and archive have different raw-entry ancestry", () => {
    const writer = make(1);
    const restorer = make(4);
    const released = make(5);
    const hub = make(940);
    const document = make(941);
    const sidebar = make(942);
    try {
      seed(writer, document, "regular");
      archiveDocument(writer, sidebar, UUID);
      send(writer, restorer);
      send(writer, released);
      // This is the protocol-8 whole-entry shape of a released Restore. It
      // changes the raw origin without adding current archive evidence.
      const raw = getDirectoryMap(released).get(UUID) as Record<string, unknown>;
      const { deleted: _deleted, ...live } = raw;
      getDirectoryMap(released).set(UUID, live);
      send(released, writer, true);
      expect(isDirectoryEntryArchived(writer, UUID)).toBe(false);
      archiveDocument(writer, sidebar, UUID);
      restoreDirectoryEntry(restorer, UUID);
      settle(hub, [writer, restorer]);
      expectArchived([writer, restorer, hub], [UUID]);
      upsertDirectoryEntry(restorer, { uuid: UUID, title: "Post-convergence metadata" });
      settle(hub, [writer, restorer]);
      expectArchived([writer, restorer, hub], [UUID]);
      expectSettled(hub, [writer, restorer]);
    } finally {
      for (const doc of [writer, restorer, released, hub, document, sidebar]) doc.destroy();
    }
  });

  it.each(["decision", "memory"] as const)("retains a held archive when the hub erases a current archived $kind repair", (kind) => {
    const writer = make(1);
    const peer = make(529468268);
    const repairer = make(300);
    const hub = make(950);
    const fresh = make(951);
    const document = make(952);
    const sidebar = make(953);
    try {
      const targets = seed(writer, document, kind);
      send(writer, peer);
      archiveDocument(writer, sidebar, UUID);
      send(writer, repairer);
      upsertDirectoryEntry(peer, { uuid: UUID, title: "Concurrent metadata" });
      send(peer, hub);
      send(writer, hub);
      expect(getDirectoryEntry(hub, UUID)?.deleted).not.toBe(true);
      setTitle(document, "Late document-room title");
      repairDirectoryStub(document, repairer, UUID, clock);
      expect(getDirectoryEntry(repairer, UUID)?.deleted).toBe(true);
      send(repairer, hub);
      // The raw repair was erased before any other current receiver saw it.
      expect(getDirectoryEntry(hub, UUID)?.title).toBe("Concurrent metadata");
      expect(getDirectoryEntry(hub, UUID)?.deleted).not.toBe(true);
      settle(hub, [writer, peer, repairer]);
      send(hub, fresh, true);
      expectArchived([writer, peer, repairer, hub, fresh], targets);
      expectSettled(hub, [writer, peer, repairer, fresh]);
    } finally {
      for (const doc of [writer, peer, repairer, hub, fresh, document, sidebar]) doc.destroy();
    }
  });

  it.each((["decision", "memory"] as const).flatMap(kind =>
    (["current", "current-before-reconcile", "released", "released-same"] as const).map(replacement => ({ kind, replacement }))))(
    "keeps a visible released archived $kind repair archived after a $replacement replacement",
    ({ kind, replacement }) => {
      const writer = make(1);
      const peer = make(2);
      const released = make(300);
      const secondReleased = make(301);
      const hub = make(400);
      const fresh = make(500);
      const document = make(501);
      const sidebar = make(502);
      try {
        const targets = seed(writer, document, kind);
        if (kind === "memory") {
          setMemoryRuntime(document, "claude");
          repairDirectoryStub(document, writer, UUID, clock);
        }
        send(writer, peer);
        archiveDocument(writer, sidebar, UUID);
        send(writer, hub);
        send(hub, released);
        send(hub, peer, true);
        setTitle(document, "Late title");
        // Released whole-entry repair preserves the tombstone but drops fields
        // it does not know, such as a memory's runtime.
        const { runtime: _runtime, ...raw } = getDirectoryMap(released).get(UUID) as Record<string, unknown>;
        getDirectoryMap(released).set(UUID, { ...raw, title: "Late title" });
        send(released, hub);
        send(hub, writer, true);
        send(hub, peer, replacement !== "current-before-reconcile");
        expectArchived([writer, peer, released, hub], targets);

        if (replacement === "current" || replacement === "current-before-reconcile") {
          if (kind === "decision") setTitle(document, "Next title");
          repairDirectoryStub(document, peer, UUID, clock);
          send(peer, hub);
        } else {
          send(released, secondReleased);
          const repairer = replacement === "released" ? secondReleased : released;
          getDirectoryMap(repairer).set(UUID, { ...raw, title: "Next title" });
          send(repairer, hub);
        }
        // A new copy can load before the earlier observers publish their evidence.
        send(hub, fresh, true);
        settle(hub, [writer, peer, fresh]);
        send(hub, released);
        send(hub, secondReleased);
        settle(hub, [writer, peer, fresh]);
        expectArchived([writer, peer, released, secondReleased, hub, fresh], targets);
        expectSettled(hub, [writer, peer, fresh]);

        // A later released Restore still follows the repaired entry's ancestry.
        const { deleted: _deleted, ...live } = getDirectoryMap(released).get(UUID) as Record<string, unknown>;
        getDirectoryMap(released).set(UUID, live);
        send(released, hub);
        settle(hub, [writer, peer, fresh]);
        for (const copy of [writer, peer, hub, fresh]) {
          expect(isDirectoryEntryArchived(copy, UUID)).toBe(false);
        }
        expectSettled(hub, [writer, peer, fresh]);
      } finally {
        for (const doc of [writer, peer, released, secondReleased, hub, fresh, document, sidebar]) doc.destroy();
      }
    },
  );

  it("keeps a released rearchive after the earlier held archive was restored", () => {
    const writer = make(1);
    const released = make(300);
    const hub = make(400);
    const fresh = make(500);
    const document = make(501);
    const sidebar = make(502);
    try {
      seed(writer, document, "regular");
      archiveDocument(writer, sidebar, UUID);
      send(writer, hub);
      send(hub, released);
      const { deleted: _deleted, ...live } = getDirectoryMap(released).get(UUID) as Record<string, unknown>;
      getDirectoryMap(released).set(UUID, live);
      send(released, hub);
      send(hub, writer, true);
      expect(isDirectoryEntryArchived(writer, UUID)).toBe(false);
      send(writer, hub);
      getDirectoryMap(released).set(UUID, { ...live, deleted: true });
      send(released, hub);
      settle(hub, [writer]);
      send(hub, fresh, true);
      expectArchived([writer, released, hub, fresh], [UUID]);
      expectSettled(hub, [writer, fresh]);
    } finally {
      for (const doc of [writer, released, hub, fresh, document, sidebar]) doc.destroy();
    }
  });

  it("a released Restore after a visible repair cancels only its causal archive, including after GC merging", () => {
    const writer = make(1);
    const peer = make(529468268);
    const released = make(300);
    const hub = make(400);
    const fresh = make(500);
    const document = make(501);
    const sidebar = make(502);
    const restorer = make(503);
    try {
      seed(writer, document, "memory");
      send(writer, peer);
      archiveDocument(writer, sidebar, UUID);
      send(writer, hub);
      send(hub, released);
      archiveDocument(peer, sidebar, UUID);
      send(peer, restorer);
      const raw = getDirectoryMap(released).get(UUID) as Record<string, unknown>;
      getDirectoryMap(released).set(UUID, { ...raw, title: "Released repaired title" });
      send(released, hub);
      send(hub, writer, true);
      send(writer, hub);
      send(peer, hub);
      const { deleted: _deleted, ...live } = getDirectoryMap(released).get(UUID) as Record<string, unknown>;
      getDirectoryMap(released).set(UUID, live);
      send(released, hub);
      settle(hub, [writer, peer]);
      send(hub, fresh, true);
      expectArchived([writer, peer, hub, fresh], [UUID]);
      // This copy saw only the other archive. Its Restore can make the entry
      // live only if the released Restore already canceled the first archive.
      restoreDirectoryEntry(restorer, UUID);
      send(restorer, hub);
      settle(hub, [writer, peer, fresh]);
      for (const copy of [writer, peer, hub, fresh]) {
        expect(isDirectoryEntryArchived(copy, UUID)).toBe(false);
      }
      expectSettled(hub, [writer, peer, fresh]);
    } finally {
      for (const doc of [writer, peer, released, hub, fresh, document, sidebar, restorer]) doc.destroy();
    }
  });

  it("a released Restore finds an adopted archive inside a merged erased history", () => {
    const peer = make(529468268);
    const released = make(300);
    const hub = make(400);
    const fresh = make(500);
    const document = make(501);
    try {
      seed(peer, document, "memory");
      send(peer, released);
      const live = getDirectoryMap(released).get(UUID) as Record<string, unknown>;
      getDirectoryMap(released).set(UUID, { ...live, deleted: true });
      getDirectoryMap(released).set(UUID, { ...live, deleted: true, title: "First released repair" });
      send(released, hub);
      send(hub, peer, true);
      upsertDirectoryEntry(peer, { uuid: UUID, title: "Current cached repair" });
      send(peer, hub);
      getDirectoryMap(released).set(UUID, { ...live, deleted: true, title: "Second released repair" });
      getDirectoryMap(released).set(UUID, live);
      // The hub erases and merges all four released writes. The archive
      // adopted by the current repair sits inside that merged causal chain.
      send(released, hub);
      expectArchived([hub], [UUID]);
      settle(hub, [peer]);
      send(hub, released);
      send(hub, fresh, true);
      for (const copy of [peer, released, hub, fresh]) {
        expect(isDirectoryEntryArchived(copy, UUID)).toBe(false);
      }
      expectSettled(hub, [peer, fresh]);
    } finally {
      for (const doc of [peer, released, hub, fresh, document]) doc.destroy();
    }
  });

  it("keeps archive evidence content-free and cannot revive permanently deleted metadata", () => {
    const writer = make(1);
    const deleter = make(2);
    const hub = make(960);
    const fresh = make(961);
    const document = make(962);
    const sidebar = make(963);
    try {
      seed(writer, document, "memory");
      send(writer, deleter);
      archiveDocument(writer, sidebar, UUID);
      const { docs: _metadata, ...evidence } = writer.toJSON();
      expect(JSON.stringify(evidence)).not.toContain("Initial title");
      expect(JSON.stringify(evidence)).not.toContain("Initial purpose");
      deleteDirectoryEntry(deleter, UUID);
      send(writer, hub);
      send(deleter, hub);
      for (const copy of [writer, deleter]) {
        send(hub, copy, true);
        enforceDeletedDirectoryEntries(copy);
        send(copy, hub);
      }
      send(hub, fresh, true);
      enforceDeletedDirectoryEntries(fresh);
      for (const copy of [writer, deleter, hub, fresh]) {
        expect(getDirectoryEntry(copy, UUID)).toBeNull();
        expect(getDirectoryMap(copy).has(UUID)).toBe(false);
        // Permanent deletion keeps only content-free evidence in the directory.
        expect(JSON.stringify(copy.toJSON())).not.toContain("Initial title");
        expect(JSON.stringify(copy.toJSON())).not.toContain("Initial purpose");
      }
      expectSettled(hub, [writer, deleter, fresh]);
    } finally {
      for (const doc of [writer, deleter, hub, fresh, document, sidebar]) doc.destroy();
    }
  });
});
