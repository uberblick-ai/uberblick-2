import { getBlocksWithInline, getMeta, memoryContent, setMemoryReview } from "@uberblick/schema";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { Rig } from "./core-helpers.js";
import { startServer } from "./core-helpers.js";

let rig: Rig;
afterEach(async () => { vi.restoreAllMocks(); await rig?.close(); });
const fields = { title: "A memory to review", description: "When this applies.", text: "Use the shared helper." };
const save = (args: Record<string, unknown> = {}) => rig.ok("save_memory", { ...fields, ...args, operation_id: randomUUID() });
const read = (uuid: string) => rig.ok("get_doc", { uuid });
const row = async (uuid: string) => (await rig.ok("get_memories")).memories.find((memory: { uuid: string }) => memory.uuid === uuid);
function review(memory: { uuid: string; version: string }, reviewedAt = Date.now()) {
  const doc = rig.instance.replicas.replica(memory.uuid).doc;
  setMemoryReview(doc, {
    reviewedBy: "A person", reviewedAt, reviewedWhere: "web", version: memory.version,
    content: memoryContent(doc, memory.uuid),
  });
}

it("keeps existing memory versions, reports the person's review and derives due on the reader's clock", async () => {
  rig = await startServer();
  const { memory } = await save({ agent: "implementer", source: { run: "writer" } });
  const doc = rig.instance.replicas.replica(memory.uuid).doc;
  const meta = getMeta(doc);
  const blocks = getBlocksWithInline(doc);
  const legacyVersion = createHash("sha256").update(JSON.stringify({
    uuid: memory.uuid, title: meta.title, description: meta.description,
    text: blocks.map(({ block }) => block.text).join("\n\n"), agent: "implementer", blocks,
  })).digest("hex");
  expect(memory.version).toBe(legacyVersion);
  expect(await read(memory.uuid)).toMatchObject({ reviewState: "new" });
  expect(await row(memory.uuid)).toMatchObject({ reviewState: "new" });
  const reviewedAt = Date.parse("2030-01-01T00:00:00Z");
  const clock = vi.spyOn(Date, "now").mockReturnValue(reviewedAt);
  review(memory, reviewedAt);
  const expectedReview = { reviewedBy: "A person", reviewedAt: "2030-01-01T00:00:00.000Z", reviewedWhere: "web", version: memory.version };
  expect(await read(memory.uuid)).toMatchObject({ version: legacyVersion, reviewState: "reviewed", review: expectedReview, source: { run: "writer" } });
  expect((await read(memory.uuid)).review).not.toHaveProperty("content");
  expect(await read(memory.uuid)).not.toHaveProperty("memoryReview");
  clock.mockReturnValue(reviewedAt + 90 * 24 * 60 * 60 * 1000);
  expect(await row(memory.uuid)).toMatchObject({ reviewState: "reviewed" });
  clock.mockReturnValue(reviewedAt + 90 * 24 * 60 * 60 * 1000 + 1);
  expect(await read(memory.uuid)).toMatchObject({ reviewState: "due", review: expectedReview });
  expect(await row(memory.uuid)).toMatchObject({ reviewState: "due" });
  await rig.ok("set_metadata", { uuid: memory.uuid, description: "A changed description" });
  expect(await read(memory.uuid)).toMatchObject({ reviewState: "changed-since-review", review: expectedReview });
  expect(await row(memory.uuid)).toMatchObject({ reviewState: "changed-since-review" });
});

it("detects changes by every memory and general editing path without trusting their timestamps", async () => {
  rig = await startServer();
  for (const change of [
    { title: "A changed title" }, { description: "Changed discovery text" }, { text: "Changed fact" },
    { agent: "reviewer" }, { repository: "other/repo" }, { runtime: "claude" }, { os: "macos" }, { session: "interactive" },
  ]) {
    const { memory } = await save();
    review(memory);
    const original = await read(memory.uuid);
    if ("text" in change) await rig.ok("edit_block", { uuid: memory.uuid, block_id: original.blocks[0].id, old_text: fields.text, new_text: change.text });
    else await rig.ok("set_metadata", { uuid: memory.uuid, ...change });
    expect(await read(memory.uuid)).toMatchObject({ reviewState: "changed-since-review", review: original.review });
    expect(await row(memory.uuid)).toMatchObject({ reviewState: "changed-since-review" });
  }
  const { memory } = await save();
  review(memory);
  await save({ ...memory, text: "Changed through memory tool" });
  expect(await read(memory.uuid)).toMatchObject({ reviewState: "changed-since-review" });
});

it("keeps a review across confirmation, tags, comments, pins, archive and restore", async () => {
  rig = await startServer();
  const { memory } = await save();
  review(memory);
  const original = await read(memory.uuid);
  await rig.ok("save_memory", { uuid: memory.uuid, version: memory.version, confirm: true, operation_id: randomUUID() });
  const tag = await rig.ok("create_tag", { name: "review-testing" });
  await rig.ok("set_metadata", { uuid: memory.uuid, tags: [tag.id] });
  await rig.ok("annotate", { uuid: memory.uuid, text: "A comment", block_id: original.blocks[0].id, start: 0, end: 3 });
  await rig.ok("pin_doc", { uuid: memory.uuid, group: "Review" });
  await rig.ok("archive_memory", { uuid: memory.uuid, operation_id: randomUUID() });
  expect(await read(memory.uuid)).toMatchObject({ version: memory.version, reviewState: "reviewed", review: original.review });
  expect(await row(memory.uuid)).toBeUndefined();
  await rig.ok("restore_doc", { uuid: memory.uuid });
  expect(await read(memory.uuid)).toMatchObject({ version: memory.version, reviewState: "reviewed", review: original.review });
  expect(await row(memory.uuid)).toMatchObject({ reviewState: "reviewed" });
});

it("refuses review inputs on every MCP write surface without changing the existing review", async () => {
  rig = await startServer();
  const { memory } = await save();
  review(memory);
  const original = await read(memory.uuid);
  const attemptedReview = { reviewedBy: "An agent", reviewedAt: 0, reviewedWhere: "web", version: memory.version };
  const calls = [
    ["save_memory", { ...fields, operation_id: "create-review" }],
    ["save_memory", { ...memory, operation_id: "replace-review" }],
    ["save_memory", { uuid: memory.uuid, version: memory.version, confirm: true, operation_id: "confirm-review" }],
    ["archive_memory", { uuid: memory.uuid, operation_id: "archive-review" }],
    ["create_doc", { title: "Refused memory", description: "No review tool", kind: "memory" }],
    ["set_metadata", { uuid: memory.uuid }],
    ["restore_revision", { uuid: memory.uuid, revision: "unknown" }],
  ] as const;
  for (const [tool, args] of calls) {
    for (const field of ["review", "memoryReview", "reviewState", "reviewedBy", "reviewedAt", "reviewedWhere"]) {
      expect((await rig.call(tool, { ...args, [field]: attemptedReview })).isError).toBe(true);
    }
  }
  expect(await read(memory.uuid)).toMatchObject({ version: memory.version, reviewState: "reviewed", review: original.review });
  expect((await rig.ok("get_memories")).memories).toHaveLength(1);
});
