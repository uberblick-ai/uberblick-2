import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  archiveDocument,
  deleteDirectoryEntry,
  directoryStubDiffers,
  documentDirectoryFields,
  getDirectoryEntry,
  getDirectoryMap,
  getMeta,
  getMetaMap,
  initDoc,
  normalizeMemorySource,
  repairDirectoryStub,
  restoreDirectoryEntry,
  setKind,
  setMemoryArchiveSource,
  setMemoryConfirmation,
  setMemorySource,
  upsertDirectoryEntry,
} from "../src/index.js";
import type { MemorySource } from "../src/index.js";
import { syncDocs } from "./helpers.js";

const UUID = "11111111-1111-4111-8111-111111111111";
const REPAIR = { now: 100, changedAt: null, coarsenessMs: 1000 };
const SOURCE = { reference: "uberblick-ai/uberblick-2#2749", run: "run_12-AB" };
const CONFIRMATION = { version: "written-version", confirmedAt: 1234, source: { run: "confirmed-2" } };

function memory(): Y.Doc {
  const doc = new Y.Doc();
  initDoc(doc, { uuid: UUID, title: "A useful lesson" });
  setKind(doc, "memory");
  return doc;
}

describe("memory trace metadata", () => {
  it("accepts only narrow source identifiers and refuses malformed writes atomically", () => {
    expect(normalizeMemorySource({ reference: "OWNER/Repo#12" })).toEqual({ reference: "owner/repo#12" });
    expect(normalizeMemorySource({ run: "run_12-AB" })).toEqual({ run: "run_12-AB" });
    expect(normalizeMemorySource(SOURCE)).toEqual(SOURCE);
    const doc = memory();
    const directory = new Y.Doc();
    setMemorySource(doc, SOURCE, "written-version");
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    const before = Y.encodeStateAsUpdate(doc);
    const directoryBefore = Y.encodeStateAsUpdate(directory);
    for (const invalid of [
      {}, null, "run-1", [], { other: "run-1" }, { reference: "owner/repo#0" },
      { reference: "https://github.com/owner/repo/issues/1" }, { reference: "owner/repo#1 " },
      { reference: "owner/repo/extra#1" }, { run: "example.com" }, { run: "/a/path" },
      { run: "a@b.com" }, { run: "free text" }, { run: "" }, { run: "x".repeat(129) },
      { run: "valid-run\n" }, { reference: "owner/repo#1\n" },
      { run: 12 }, { reference: "owner/repo#1", extra: "unknown" },
    ]) {
      expect(normalizeMemorySource(invalid)).toBeNull();
      expect(() => setMemorySource(doc, invalid as MemorySource, "new-version")).toThrow();
      expect(() => setMemoryArchiveSource(doc, invalid as MemorySource)).toThrow();
      if (invalid !== null) {
        expect(() => upsertDirectoryEntry(directory, {
          uuid: UUID, title: "Changed", updatedAt: 200, memorySource: invalid as MemorySource,
        })).toThrow();
      }
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
      expect(Y.encodeStateAsUpdate(directory)).toEqual(directoryBefore);
    }
    expect(() => setMemorySource(doc, SOURCE)).toThrow();
    expect(() => setMemoryConfirmation(doc, { version: "", confirmedAt: 12 })).toThrow();
    expect(() => setMemoryConfirmation(doc, { version: "v", confirmedAt: Number.NaN })).toThrow();
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    doc.destroy();
    directory.destroy();
  });

  it("syncs each source and confirmation with the version it covers as an atomic value", () => {
    const a = memory();
    const b = new Y.Doc();
    syncDocs(a, b);
    setMemorySource(a, SOURCE, "written-version");
    setMemoryConfirmation(a, CONFIRMATION);
    setMemorySource(b, { run: "another-writer" }, "other-version");
    setMemoryConfirmation(b, { version: "other-version", confirmedAt: 5678 });
    syncDocs(a, b);
    const meta = getMeta(a);
    expect(getMeta(b)).toEqual(meta);
    expect([
      { source: SOURCE, version: "written-version" },
      { source: { run: "another-writer" }, version: "other-version" },
    ]).toContainEqual({ source: meta.memorySource, version: meta.memorySourceVersion });
    expect([CONFIRMATION, { version: "other-version", confirmedAt: 5678 }]).toContainEqual(meta.memoryConfirmation);
    setMemorySource(a, undefined);
    setMemoryConfirmation(a, undefined);
    syncDocs(a, b);
    for (const doc of [a, b]) {
      expect(getMeta(doc)).not.toHaveProperty("memorySource");
      expect(getMeta(doc)).not.toHaveProperty("memorySourceVersion");
      expect(getMeta(doc)).not.toHaveProperty("memoryConfirmation");
      doc.destroy();
    }
  });

  it("keeps pending archive attribution through room hydration and gates traces by memory kind", () => {
    const staged = new Y.Doc();
    setMemoryArchiveSource(staged, SOURCE);
    expect(getMeta(staged)).not.toHaveProperty("memoryArchiveSource");
    const hydrated = memory();
    syncDocs(staged, hydrated);
    expect(getMeta(staged).memoryArchiveSource).toEqual(SOURCE);
    for (const kind of ["", "decision"] as const) {
      setKind(staged, kind);
      const before = Y.encodeStateAsUpdate(staged);
      expect(() => setMemorySource(staged, SOURCE, "v")).toThrow();
      expect(() => setMemoryConfirmation(staged, CONFIRMATION)).toThrow();
      expect(() => setMemoryArchiveSource(staged, SOURCE)).toThrow();
      expect(getMeta(staged)).not.toHaveProperty("memoryArchiveSource");
      expect(Y.encodeStateAsUpdate(staged)).toEqual(before);
    }
    staged.destroy();
    hydrated.destroy();
  });

  it("ignores malformed or incomplete stored trace metadata without rewriting a room", () => {
    const doc = memory();
    const meta = getMetaMap(doc);
    meta.set("memoryAuthorship", { source: SOURCE });
    meta.set("memoryConfirmation", { version: "v", confirmedAt: 12, source: { run: "a path" } });
    meta.set("memoryArchiveSource", { run: "bad.example" });
    const before = Y.encodeStateAsUpdate(doc);
    for (const field of ["memorySource", "memorySourceVersion", "memoryConfirmation", "memoryArchiveSource"]) {
      expect(getMeta(doc)).not.toHaveProperty(field);
    }
    expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    doc.destroy();
  });
});

describe("memory trace directory caches", () => {
  it("preserves traces across rewrites, sync, archive and restore, then clears them explicitly", () => {
    const doc = memory();
    const directory = new Y.Doc();
    const replica = new Y.Doc();
    const sidebar = new Y.Doc();
    setMemorySource(doc, SOURCE, "written-version");
    setMemoryConfirmation(doc, CONFIRMATION);
    setMemoryArchiveSource(doc, { run: "archiver-1" });
    const traces = {
      memorySource: SOURCE, memorySourceVersion: "written-version", memoryConfirmation: CONFIRMATION,
      memoryArchiveSource: { run: "archiver-1" },
    };
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    upsertDirectoryEntry(directory, { uuid: UUID, title: "A useful lesson" });
    archiveDocument(directory, sidebar, UUID);
    syncDocs(directory, replica);
    expect(getDirectoryEntry(replica, UUID)).toMatchObject({ ...traces, deleted: true });
    restoreDirectoryEntry(replica, UUID);
    syncDocs(directory, replica);
    expect(getDirectoryEntry(directory, UUID)).toMatchObject(traces);
    expect(directoryStubDiffers(getDirectoryEntry(directory, UUID), getMeta(doc), documentDirectoryFields(doc))).toBe(false);

    setMemorySource(doc, undefined);
    setMemoryConfirmation(doc, undefined);
    setMemoryArchiveSource(doc, undefined);
    expect(directoryStubDiffers(getDirectoryEntry(directory, UUID), getMeta(doc), documentDirectoryFields(doc))).toBe(true);
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    for (const field of Object.keys(traces)) {
      expect(getDirectoryEntry(directory, UUID)).not.toHaveProperty(field);
      expect(getDirectoryMap(directory).get(UUID)).not.toHaveProperty(field);
    }
    deleteDirectoryEntry(directory, UUID);
    expect(getDirectoryEntry(directory, UUID)).toBeNull();
    for (const current of [doc, directory, replica, sidebar]) current.destroy();
  });

  it("repairs released-client field loss while archived without altering the authored timestamp", () => {
    const doc = memory();
    const directory = new Y.Doc();
    setMemorySource(doc, SOURCE, "written-version");
    setMemoryConfirmation(doc, CONFIRMATION);
    setMemoryArchiveSource(doc, { run: "archiver-1" });
    repairDirectoryStub(doc, directory, UUID, { ...REPAIR, changedAt: 50 });
    const current = getDirectoryEntry(directory, UUID)!;
    const {
      memorySource: _source, memorySourceVersion: _version,
      memoryConfirmation: _confirmation, memoryArchiveSource: _archiveSource, ...releasedView
    } = current;
    getDirectoryMap(directory).set(UUID, { ...releasedView, deleted: true });
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    expect(getDirectoryEntry(directory, UUID)).toMatchObject({
      memorySource: SOURCE, memorySourceVersion: "written-version", memoryConfirmation: CONFIRMATION,
      memoryArchiveSource: { run: "archiver-1" }, updatedAt: 50, deleted: true,
    });
    const before = Y.encodeStateAsUpdate(directory);
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    expect(Y.encodeStateAsUpdate(directory)).toEqual(before);
    setKind(doc, "");
    restoreDirectoryEntry(directory, UUID);
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    for (const field of ["memorySource", "memorySourceVersion", "memoryConfirmation", "memoryArchiveSource"]) {
      expect(getDirectoryEntry(directory, UUID)).not.toHaveProperty(field);
    }
    doc.destroy();
    directory.destroy();
  });
});
