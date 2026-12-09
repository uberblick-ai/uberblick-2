import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import * as Y from "yjs";
import { createHash, webcrypto } from "node:crypto";
import {
  appendBlock, directoryRoom, editBlock, getBlocks, getMeta, initDoc, memoryContent,
  memoryReviewChanged, serializeMemoryContent, setDescription, setKind, setMemoryAgent,
  setMemoryConfirmation, setMemoryReview, setMemorySource, setTitle, tombstoneDirectoryEntry, upsertDirectoryEntry,
} from "@uberblick/schema";
import type { RoomConnection } from "../src/collab/rooms.js";
import { reviewMemory } from "../src/collab/review-memory.js";
import { MemoryReview } from "../src/ui/document/MemoryReview.js";
import { act, render, renderSettled } from "./react-render.js";

const WORKSPACE = "6f4c8a51-2b7d-4e39-9a06-c81d3f572be4";
const UUID = "9f3c1a2b-0000-4000-8000-0123456789ab";
const documents: Y.Doc[] = [];

afterEach(() => {
  vi.restoreAllMocks(); vi.unstubAllGlobals();
  for (const document of documents.splice(0)) document.destroy();
});

function connection(room: string): RoomConnection {
  const ydoc = new Y.Doc(); documents.push(ydoc);
  return { room, ydoc, status: { writable: true, synced: true }, onStatusChange: () => () => {} } as unknown as RoomConnection;
}

function fixture() {
  vi.stubGlobal("crypto", webcrypto);
  const source = connection(`${WORKSPACE}/${UUID}`);
  const directory = connection(directoryRoom(WORKSPACE));
  initDoc(source.ydoc, { uuid: UUID, title: "Original memory" });
  setKind(source.ydoc, "memory");
  setDescription(source.ydoc, "Original description");
  appendBlock(source.ydoc, { type: "paragraph", text: "Keep original words" });
  upsertDirectoryEntry(directory.ydoc, { uuid: UUID, title: "Original memory", kind: "memory", createdAt: 1 });
  const content = memoryContent(source.ydoc);
  const version = createHash("sha256").update(serializeMemoryContent(content)).digest("hex");
  return { source, directory, content, version };
}

describe("a person's memory review", () => {
  it("records the shown memory version and person, and shows only traces for the current content", async () => {
    const fix = fixture();
    setMemorySource(fix.source.ydoc, { reference: "uberblick-ai/uberblick-2#2750", run: "writer-run" }, fix.version);
    setMemoryConfirmation(fix.source.ydoc, { version: fix.version, confirmedAt: Date.now(), source: { run: "confirmer-run" } });
    const view = await renderSettled(<MemoryReview connection={fix.source} directory={fix.directory} displayName="  Alex  " archived={false} />);
    await waitFor(() => expect(view.container.textContent).toContain("Content source:"));
    expect(view.container.textContent).toContain("writer-run");
    expect(view.container.textContent).toContain("Last confirmed");
    expect(view.container.textContent).toContain("confirmer-run");
    await act(async () => screen.getByRole("button", { name: "Mark reviewed" }).click());
    await waitFor(() => expect(getMeta(fix.source.ydoc).memoryReview).toMatchObject({ reviewedBy: "Alex", reviewedWhere: "web", version: fix.version }));
    const review = getMeta(fix.source.ydoc).memoryReview;
    expect(review?.content).toEqual(fix.content);
    expect(typeof review?.reviewedAt).toBe("number");
    expect(view.container.querySelector(".ub-memory-review-state")?.textContent).toBe("Reviewed");
    expect(view.container.textContent).toContain("Reviewed by Alex");
    expect(view.container.textContent).toContain("Web app");
    await act(async () => {
      setTitle(fix.source.ydoc, "Updated memory");
      setDescription(fix.source.ydoc, "Updated description");
      setMemoryAgent(fix.source.ydoc, "reviewer");
      const block = getBlocks(fix.source.ydoc)[0]!;
      editBlock(fix.source.ydoc, block.id, block.text, "Keep changed words", { rev: block.rev });
    });
    expect(view.container.querySelector(".ub-memory-review-state")?.textContent).toBe("Changed since review");
    expect(view.container.textContent).not.toContain("Content source:");
    expect(view.container.textContent).not.toContain("Last confirmed");
    const changes = view.container.querySelector(".ub-memory-changes")!;
    expect(changes.textContent).toContain("Changes since review");
    expect(changes.textContent).toContain("Scope: agent");
    expect(changes.querySelector('[data-revision-change="removed"]')?.textContent).toBe("Original");
    expect(changes.querySelector('[data-revision-change="added"]')?.textContent).toBe("Updated");
    const body = within(changes as HTMLElement).getByRole("textbox", { name: "Memory text changes since review" });
    expect(body.querySelector('[data-revision-change="removed"]')?.textContent).toBe("original");
    expect(body.querySelector('[data-revision-change="added"]')?.textContent).toBe("changed");
  });

  it("explains a missing display name and withholds writes for archived and read-only memories", async () => {
    const fix = fixture();
    const view = render(<MemoryReview connection={fix.source} directory={fix.directory} displayName="" archived={false} />);
    expect(screen.getByText("Set a display name before marking a memory reviewed.")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Mark reviewed" }).hasAttribute("disabled")).toBe(true);
    view.rerender(<MemoryReview connection={fix.source} directory={fix.directory} displayName="Alex" archived />);
    expect(screen.queryByRole("button", { name: "Mark reviewed" })).toBeNull();
    fix.source.status.writable = false;
    view.rerender(<MemoryReview connection={fix.source} directory={fix.directory} displayName="Alex" archived={false} />);
    expect(screen.getByText("Wait for this memory to synchronize and become writable.")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Mark reviewed" }).hasAttribute("disabled")).toBe(true);
    expect(getMeta(fix.source.ydoc).memoryReview).toBeUndefined();
  });

  it("keeps edits arriving during hashing awaiting review and rechecks archive admission after hashing", async () => {
    const fix = fixture();
    let finish!: (digest: ArrayBuffer) => void;
    vi.spyOn(crypto.subtle, "digest").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = reviewMemory({ connection: fix.source, directory: fix.directory }, "Alex", fix.content);
    setTitle(fix.source.ydoc, "An edit after clicking review");
    finish(new Uint8Array(Buffer.from(fix.version, "hex")).buffer);
    await expect(pending).resolves.toEqual({ ok: true });
    const review = getMeta(fix.source.ydoc).memoryReview;
    expect(review?.version).toBe(fix.version);
    expect(review?.content.title).toBe("Original memory");
    expect(memoryReviewChanged(memoryContent(fix.source.ydoc), review)).toBe(true);
    const second = reviewMemory({ connection: fix.source, directory: fix.directory }, "Alex", memoryContent(fix.source.ydoc));
    tombstoneDirectoryEntry(fix.directory.ydoc, UUID);
    finish(new Uint8Array(32).buffer);
    await expect(second).resolves.toEqual({ ok: false, message: "Restore this memory before marking it reviewed." });
    expect(getMeta(fix.source.ydoc).memoryReview).toEqual(review);
  });

  it("becomes due without a content edit and retains the review's author and time", async () => {
    const fix = fixture();
    setMemoryReview(fix.source.ydoc, { reviewedBy: "Alex", reviewedAt: Date.now() - 91 * 24 * 60 * 60 * 1000, reviewedWhere: "web", version: fix.version, content: fix.content });
    const view = await renderSettled(<MemoryReview connection={fix.source} directory={fix.directory} displayName="Alex" archived={false} />);
    expect(view.container.querySelector(".ub-memory-review-state")?.textContent).toBe("Due");
    expect(view.container.textContent).toContain("Reviewed by Alex");
    expect(view.container.querySelector("time")?.getAttribute("dateTime")).toBe(new Date(getMeta(fix.source.ydoc).memoryReview!.reviewedAt).toISOString());
  });
});
