import { afterEach, expect, it } from "vitest";
import * as Y from "yjs";
import {
  directoryRoom, getDirectoryMap, tombstoneDirectoryEntry, upsertDirectoryEntry,
} from "@uberblick/schema";
import { MirrorStore, type UpdateOrigin } from "../src/store.js";
import { openWorkspaceReplicas, type WorkspaceReplicaSet } from "../src/workspace-replicas.js";
import { cleanupTestResources, testConfig } from "./core-helpers.js";

const UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const workspaces: WorkspaceReplicaSet[] = [];
const documents: Y.Doc[] = [];

afterEach(async () => {
  await cleanupTestResources({
    clients: workspaces.splice(0).map(workspace => () => workspace.close()),
    after: documents.splice(0).map(doc => () => doc.destroy()),
  });
});

function document(clientID: number): Y.Doc {
  const doc = new Y.Doc();
  doc.clientID = clientID;
  documents.push(doc);
  return doc;
}

function workspace(store?: MirrorStore): WorkspaceReplicaSet {
  const opened = openWorkspaceReplicas(testConfig({ compactAfter: 100_000 }), {
    hubFree: true,
    ...(store === undefined ? {} : { store }),
  });
  workspaces.push(opened);
  return opened;
}

/** The trace's higher-ID peer changes the whole entry without seeing the archive. */
function concurrentWrites(): { archived: Uint8Array; unseen: Uint8Array; merged: Uint8Array } {
  const seed = document(100);
  const writer = document(298595204);
  const peer = document(529468268);
  const hub = document(600);
  upsertDirectoryEntry(seed, { uuid: UUID, title: "Initial title" });
  const initial = Y.encodeStateAsUpdate(seed);
  Y.applyUpdate(writer, initial);
  Y.applyUpdate(peer, initial);
  tombstoneDirectoryEntry(writer, UUID);
  upsertDirectoryEntry(peer, { uuid: UUID, title: "Concurrent title" });
  const archived = Y.encodeStateAsUpdate(writer);
  const unseen = Y.encodeStateAsUpdate(peer);
  Y.applyUpdate(hub, archived);
  Y.applyUpdate(hub, unseen);
  expect(getDirectoryMap(hub).get(UUID)).not.toMatchObject({ deleted: true });
  return { archived, unseen, merged: Y.encodeStateAsUpdate(hub) };
}

function durableDirectory(store: MirrorStore, room: string): Y.Doc {
  const durable = document(700);
  const slice = store.readSince(room, 0);
  if (slice.snapshot !== null) Y.applyUpdate(durable, slice.snapshot.state);
  for (const update of slice.updates) Y.applyUpdate(durable, update.payload);
  return durable;
}

it("logs and queues the held tombstone after an incoming unseen write, then settles", () => {
  const { archived, unseen } = concurrentWrites();
  const { replicas, store } = workspace();
  const directory = replicas.directory();
  directory.doc.clientID = 900000000;
  Y.applyUpdate(directory.doc, archived);
  const baseline = store.readSince(directory.room, 0).updates.at(-1)?.seq ?? 0;
  store.clearPending(directory.room, baseline);

  Y.applyUpdate(directory.doc, unseen);

  expect(getDirectoryMap(directory.doc).get(UUID)).toMatchObject({ deleted: true });
  expect(getDirectoryMap(durableDirectory(store, directory.room)).get(UUID)).toMatchObject({ deleted: true });
  expect(store.pendingRooms()).toContainEqual({
    room: directory.room,
    seq: store.readSince(directory.room, baseline).updates.at(-1)?.seq,
  });
  const count = store.updateCount(directory.room);
  replicas.refresh();
  replicas.refresh();
  expect(store.updateCount(directory.room)).toBe(count);
  expect(store.isIndexed(UUID)).toBe(false);
});

it.each(["tail", "snapshot"])("reconstructs and durably projects a held archive from %s replay", representation => {
  const { merged } = concurrentWrites();
  const config = testConfig();
  const store = new MirrorStore(":memory:", config.workspaceId);
  const room = directoryRoom(config.workspaceId);
  const received = store.appendUpdate(room, merged, "remote");
  if (representation === "snapshot") store.compact(room, merged, received);
  expect(store.pendingRooms()).toEqual([]);

  const { replicas } = workspace(store);

  expect(getDirectoryMap(replicas.directory().doc).get(UUID)).toMatchObject({ deleted: true });
  expect(getDirectoryMap(durableDirectory(store, room)).get(UUID)).toMatchObject({ deleted: true });
  const projections = store.readSince(room, received).updates;
  expect(projections.length).toBeGreaterThan(0);
  expect(projections.every(update => update.remote !== true)).toBe(true);
  expect(store.pendingRooms()).toContainEqual({ room, seq: projections.at(-1)?.seq });
  const count = store.updateCount(room);
  replicas.refresh();
  expect(store.updateCount(room)).toBe(count);
});

it("quarantines when the incoming write is durable but its archive projection is refused", () => {
  class RefusingProjectionStore extends MirrorStore {
    successfulAppends: number | null = null;

    override appendUpdate(room: string, payload: Uint8Array, origin: UpdateOrigin): number {
      if (this.successfulAppends !== null) {
        if (this.successfulAppends === 0) throw new Error("simulated archive projection failure");
        this.successfulAppends -= 1;
      }
      return super.appendUpdate(room, payload, origin);
    }
  }
  const { archived, unseen } = concurrentWrites();
  const config = testConfig();
  const store = new RefusingProjectionStore(":memory:", config.workspaceId);
  const { replicas } = workspace(store);
  const directory = replicas.directory();
  directory.doc.clientID = 900000000;
  Y.applyUpdate(directory.doc, archived);
  store.successfulAppends = 1;

  Y.applyUpdate(directory.doc, unseen);

  expect(() => replicas.assertHealthy()).toThrow("simulated archive projection failure");
  expect(replicas.sync.isQuarantined()).toBe(true);
  expect(getDirectoryMap(durableDirectory(store, directory.room)).get(UUID)).not.toMatchObject({ deleted: true });
});
