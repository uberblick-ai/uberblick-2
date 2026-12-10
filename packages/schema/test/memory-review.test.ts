import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import {
  MEMORY_REVIEW_PERIOD_MS, addComment, appendBlock, archiveDocument, createAnnotation,
  deleteDirectoryEntry, directoryStubDiffers, documentDirectoryFields, editBlock,
  findBlockElement, getBlocksWithInline, getDirectoryEntry, getDirectoryMap, getMeta, getMetaMap,
  initDoc, memoryContent, memoryReviewChanged, memoryReviewState, normalizeMemoryReview,
  repairDirectoryStub, restoreDirectoryEntry, serializeMemoryContent, setDescription, setKind,
  setMemoryAgent, setMemoryConfirmation, setMemoryOs, setMemoryRepository, setMemoryReview,
  setMemoryRuntime, setMemorySession, setMemorySource, setTags, setTitle, upsertDirectoryEntry,
} from "../src/index.js";
import type { MemoryReview } from "../src/index.js";
import { syncDocs } from "./helpers.js";

const UUID = "11111111-1111-4111-8111-111111111111";
const BLOCK = "22222222-2222-4222-8222-222222222222";
const WHEN = Date.UTC(2026, 11, 9);
const REPAIR = { now: WHEN, changedAt: null, coarsenessMs: 1000 };

function memory(): Y.Doc {
  const doc = new Y.Doc();
  initDoc(doc, { uuid: UUID, title: "Memory" });
  setKind(doc, "memory");
  const block = appendBlock(doc, { type: "paragraph", inline: [
    { text: "Keep", marks: { bold: true } }, { text: " it", marks: {} },
  ] });
  findBlockElement(doc, block)!.setAttribute("id", BLOCK);
  return doc;
}

function review(doc: Y.Doc, reviewedBy = "A person"): MemoryReview {
  const content = memoryContent(doc, UUID);
  return {
    reviewedBy, reviewedAt: WHEN, reviewedWhere: "web",
    version: createHash("sha256").update(serializeMemoryContent(content)).digest("hex"), content,
  };
}

function state(doc: Y.Doc, now = WHEN) {
  const current = getMeta(doc).memoryReview;
  return memoryReviewState({ memoryReview: current, memoryReviewChanged: memoryReviewChanged(memoryContent(doc, UUID), current) }, now);
}

describe("memory review content and state", () => {
  it.each([false, true])("preserves pre-review version bytes and hash, with scope: %s", (scoped) => {
    const doc = memory();
    if (scoped) {
      setMemoryAgent(doc, "implementer");
      setMemoryRepository(doc, "owner/repo");
      setMemoryRuntime(doc, "codex");
      setMemoryOs(doc, "linux");
      setMemorySession(doc, "headless");
    }
    const meta = getMeta(doc, UUID);
    const blocks = getBlocksWithInline(doc);
    const historical = JSON.stringify({
      uuid: UUID, title: meta.title, description: meta.description,
      text: blocks.map(({ block }) => block.text).join("\n\n"),
      ...(meta.agent === undefined ? {} : { agent: meta.agent }),
      ...(meta.repository === undefined ? {} : { repository: meta.repository }),
      ...(meta.runtime === undefined ? {} : { runtime: meta.runtime }),
      ...(meta.os === undefined ? {} : { os: meta.os }),
      ...(meta.session === undefined ? {} : { session: meta.session }), blocks,
    });
    expect(serializeMemoryContent(memoryContent(doc, UUID))).toBe(historical);
    const saved = review(doc);
    expect(saved.version).toBe(scoped
      ? "48c203944f5fa2c9564058afe63befd7f463e3a3ee26cd0cd4544ecf662ac98a"
      : "5f9353d01d3afd4b09e02a28397c231506364c92b8cdf0600fc338ae78f92f1b");
    setMemorySource(doc, { run: "writer" }, saved.version);
    setMemoryConfirmation(doc, { version: saved.version, confirmedAt: WHEN });
    setMemoryReview(doc, saved);
    expect(review(doc).version).toBe(saved.version);
    expect(getMeta(doc).memorySourceVersion).toBe(saved.version);
    expect(getMeta(doc).memoryConfirmation?.version).toBe(saved.version);
    doc.destroy();
  });

  it("uses reading-clock elapsed time and gives changed content precedence over due", () => {
    const doc = memory();
    expect(state(doc)).toBe("new");
    setMemoryReview(doc, review(doc));
    expect(state(doc, WHEN - 1)).toBe("reviewed");
    expect(state(doc, WHEN + MEMORY_REVIEW_PERIOD_MS)).toBe("reviewed");
    expect(state(doc, WHEN + MEMORY_REVIEW_PERIOD_MS + 1)).toBe("due");
    setTitle(doc, "Changed on a machine with a wrong clock");
    expect(state(doc, WHEN - MEMORY_REVIEW_PERIOD_MS)).toBe("changed-since-review");
    expect(state(doc, WHEN + MEMORY_REVIEW_PERIOD_MS + 1)).toBe("changed-since-review");
    setMemoryReview(doc, review(doc));
    expect(state(doc)).toBe("reviewed");
    doc.destroy();
  });

  it.each([
    ["title", (doc: Y.Doc): void => setTitle(doc, "Changed")],
    ["description", (doc: Y.Doc): void => setDescription(doc, "Changed")],
    ["text", (doc: Y.Doc): void => { editBlock(doc, BLOCK, "Keep it", "Changed"); }],
    ["agent", (doc: Y.Doc): void => setMemoryAgent(doc, "reviewer")],
    ["repository", (doc: Y.Doc): void => setMemoryRepository(doc, "owner/repo")],
    ["runtime", (doc: Y.Doc): void => setMemoryRuntime(doc, "codex")],
    ["os", (doc: Y.Doc): void => setMemoryOs(doc, "linux")],
    ["session", (doc: Y.Doc): void => setMemorySession(doc, "headless")],
    ["released-client metadata", (doc: Y.Doc): void => { getMetaMap(doc).set("description", "Older client"); }],
  ] as const)("keeps every %s change awaiting review independently of timestamps", (_name, change) => {
    const doc = memory();
    setMemoryReview(doc, review(doc));
    change(doc);
    expect(state(doc)).toBe("changed-since-review");
    const directory = new Y.Doc();
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    expect(memoryReviewState(getDirectoryEntry(directory, UUID)!, WHEN)).toBe("changed-since-review");
    doc.destroy();
    directory.destroy();
  });

  it("ignores tags, comments, source and confirmations and returns to reviewed with the same content", () => {
    const doc = memory();
    const saved = review(doc);
    setMemoryReview(doc, saved);
    setTags(doc, ["tag"]);
    const thread = createAnnotation(doc, BLOCK, 0, 4, "Reader", "Please check");
    addComment(doc, thread.id, "Writer", "Checked");
    setMemorySource(doc, { run: "writer" }, saved.version);
    setMemoryConfirmation(doc, { version: saved.version, confirmedAt: WHEN + 1 });
    expect(state(doc)).toBe("reviewed");
    setTitle(doc, "Changed");
    expect(state(doc)).toBe("changed-since-review");
    setTitle(doc, saved.content.title);
    expect(state(doc)).toBe("reviewed");
    doc.destroy();
  });

  it("ignores malformed and foreign-kind reviews without rewriting their storage", () => {
    const doc = memory();
    const saved = review(doc);
    for (const invalid of [null, {}, { ...saved, reviewedBy: " " }, { ...saved, reviewedAt: Infinity },
      { ...saved, reviewedWhere: "mcp" }, { ...saved, version: "short" },
      { ...saved, content: { ...saved.content, blocks: [{ block: { text: "fake" } }] } },
      { ...saved, content: { ...saved.content, text: "different from blocks" } }]) {
      expect(normalizeMemoryReview(invalid)).toBeNull();
      getMetaMap(doc).set("memoryReview", invalid);
      const before = Y.encodeStateAsUpdate(doc);
      expect(getMeta(doc).memoryReview).toBeUndefined();
      expect(state(doc)).toBe("new");
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
      expect(() => setMemoryReview(doc, invalid as MemoryReview)).toThrow();
      expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
    }
    setMemoryReview(doc, saved);
    setKind(doc, "");
    expect(getMeta(doc).memoryReview).toBeUndefined();
    expect(() => setMemoryReview(doc, saved)).toThrow();
    doc.destroy();
  });
});

describe("memory review persistence and directory repair", () => {
  it("syncs complete reviews atomically and caches only attribution, retaining them through archive and restore", () => {
    const doc = memory();
    const peer = new Y.Doc();
    const directory = new Y.Doc();
    const sidebar = new Y.Doc();
    const first = review(doc);
    setMemoryReview(doc, first);
    syncDocs(doc, peer);
    const second = { ...review(peer, "Another person"), reviewedAt: WHEN + 1 };
    setMemoryReview(peer, second);
    syncDocs(doc, peer);
    expect(getMeta(doc).memoryReview).toEqual(second);
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    const { content: _content, ...info } = second;
    expect(getDirectoryEntry(directory, UUID)?.memoryReview).toEqual(info);
    expect(getDirectoryMap(directory).get(UUID)).not.toHaveProperty("memoryReview.content");
    upsertDirectoryEntry(directory, { uuid: UUID, title: "Memory" });
    archiveDocument(directory, sidebar, UUID);
    expect(memoryReviewState(getDirectoryEntry(directory, UUID)!, WHEN)).toBe("reviewed");
    restoreDirectoryEntry(directory, UUID);
    expect(getDirectoryEntry(directory, UUID)?.memoryReview).toEqual(info);
    expect(state(doc)).toBe("reviewed");
    for (const current of [doc, peer, directory, sidebar]) current.destroy();
  });

  it.each([false, true])("repairs released-client review-field loss, archived: %s", (archived) => {
    const doc = memory();
    const directory = new Y.Doc();
    setMemoryReview(doc, review(doc));
    repairDirectoryStub(doc, directory, UUID, { ...REPAIR, changedAt: 50 });
    const { memoryReview: _review, memoryReviewChanged: _changed, ...released } = getDirectoryEntry(directory, UUID)!;
    getDirectoryMap(directory).set(UUID, { ...released, ...(archived ? { deleted: true } : {}) });
    expect(directoryStubDiffers(getDirectoryEntry(directory, UUID), getMeta(doc), documentDirectoryFields(doc))).toBe(true);
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    const repaired = getDirectoryEntry(directory, UUID)!;
    expect(repaired.updatedAt).toBe(50);
    expect(repaired.deleted).toBe(archived ? true : undefined);
    expect(memoryReviewState(repaired, WHEN)).toBe("reviewed");
    const before = Y.encodeStateAsUpdate(directory);
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    expect(Y.encodeStateAsUpdate(directory)).toEqual(before);
    deleteDirectoryEntry(directory, UUID);
    repairDirectoryStub(doc, directory, UUID, REPAIR);
    expect(getDirectoryEntry(directory, UUID)).toBeNull();
    expect(getDirectoryMap(directory).has(UUID)).toBe(false);
    doc.destroy();
    directory.destroy();
  });
});
