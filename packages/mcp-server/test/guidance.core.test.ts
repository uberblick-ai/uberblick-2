import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { createTagCatalogEntry, deleteTagCatalogEntry, listDirectory, tombstoneDirectoryEntry, upsertDirectoryEntry } from "@uberblick/schema";
import { STARTUP_ORIENTATION } from "../src/help-topics.js";
import { startupInstructions } from "../src/startup-instructions.js";
import { tools } from "../src/tool-table.js";
import { removeTempDirs, startServer } from "./core-helpers.js";
import type { Rig } from "./core-helpers.js";

const rigs: Rig[] = [];
const marker = "5a7808ea-1c79-4330-af35-3f67f9f38a3b";
async function local(): Promise<Rig> {
  const rig = await startServer();
  rigs.push(rig);
  return rig;
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const rig of rigs.splice(0)) await rig.close();
  removeTempDirs();
});

it("selects only the ten most recently updated live guidance pointers from local directory stubs", async () => {
  const rig = await local();
  const { replicas } = rig.instance;
  const marker = createTagCatalogEntry(replicas.settings().doc, "guidance").id;
  const directory = replicas.directory().doc;
  const documents = Array.from({ length: 12 }, (_, index) => ({
    uuid: randomUUID(), title: `Guide ${index}`, tags: [marker], updatedAt: 100 + index,
    description: "Do not inject this description.",
  }));
  for (const entry of documents) upsertDirectoryEntry(directory, entry);
  const archived = randomUUID();
  upsertDirectoryEntry(directory, { uuid: archived, title: "Archived guide", tags: [marker], updatedAt: 1000 });
  tombstoneDirectoryEntry(directory, archived);
  upsertDirectoryEntry(directory, { uuid: randomUUID(), title: "Other page", tags: [], updatedAt: 2000 });

  // Any hydration, refresh or settle would make this lookup depend on more than local stubs.
  for (const method of ["replica", "refresh", "settle"] as const) {
    vi.spyOn(replicas, method).mockImplementation(() => { throw new Error(`Unexpected ${method}`); });
  }
  const pointers = documents.slice(2).reverse().map(({ title, uuid }) => `${title} (\`${uuid}\`)`).join(", ");
  expect(startupInstructions(replicas)).toBe(`${STARTUP_ORIENTATION}\n\nWorkspace guidance: before your first write, read the pages that apply to your change with \`get_doc\`: ${pointers}.`);
  for (const method of ["replica", "refresh", "settle"] as const) expect(replicas[method]).not.toHaveBeenCalled();
});

it("renders guidance titles as single bounded lines without changing stored titles or UUIDs", async () => {
  const rig = await local();
  const { replicas } = rig.instance;
  const marker = createTagCatalogEntry(replicas.settings().doc, "guidance").id;
  const directory = replicas.directory().doc;
  const controls = Array.from({ length: 32 }, (_, index) => String.fromCharCode(index)).join("") +
    Array.from({ length: 33 }, (_, index) => String.fromCharCode(127 + index)).join("");
  const cases = [
    { title: " \tFirst\r\nsecond\u2028third\u2029fourth\u00a0\u2003 ", shown: "First second third fourth" },
    { title: `${controls}Control${controls} \t title${controls}`, shown: "Control title" },
    { title: " \u0000\r\n\u2028\u2029\u009f ", shown: "" },
    { title: "a".repeat(80), shown: "a".repeat(80) },
    { title: "a".repeat(81), shown: `${"a".repeat(79)}…` },
    { title: `${"a".repeat(79)}🧭`, shown: `${"a".repeat(79)}🧭` },
    { title: `${"a".repeat(78)}🧭bc`, shown: `${"a".repeat(78)}🧭…` },
    { title: `  ${" \r\n\u0000 ".repeat(100)}Short guide  `, shown: "Short guide" },
  ].map((entry, index) => ({ ...entry, uuid: randomUUID(), tags: [marker], updatedAt: 100 - index }));
  for (const entry of cases) upsertDirectoryEntry(directory, entry);

  const pointers = cases.map(({ shown, uuid }) => `${shown} (\`${uuid}\`)`).join(", ");
  expect(startupInstructions(replicas)).toBe(`${STARTUP_ORIENTATION}\n\nWorkspace guidance: before your first write, read the pages that apply to your change with \`get_doc\`: ${pointers}.`);
  expect(listDirectory(directory)).toEqual(expect.arrayContaining(cases.map(({ uuid, title }) => expect.objectContaining({ uuid, title }))));
});

it("keeps the plain orientation for an empty replica, absent or deleted tag, and archived guidance", async () => {
  const rig = await local();
  const { replicas } = rig.instance;
  expect(startupInstructions(replicas)).toBe(STARTUP_ORIENTATION);
  deleteTagCatalogEntry(replicas.settings().doc, createTagCatalogEntry(replicas.settings().doc, "guidance").id);
  const uuid = randomUUID();
  upsertDirectoryEntry(replicas.directory().doc, { uuid, title: "Guide", tags: [marker] });
  expect(startupInstructions(replicas)).toBe(STARTUP_ORIENTATION);
  createTagCatalogEntry(replicas.settings().doc, "guidance", marker);
  expect(startupInstructions(replicas)).toContain(uuid);
  deleteTagCatalogEntry(replicas.settings().doc, marker);
  expect(startupInstructions(replicas)).toBe(STARTUP_ORIENTATION);
  const replacement = createTagCatalogEntry(replicas.settings().doc, "guidance");
  upsertDirectoryEntry(replicas.directory().doc, { uuid, title: "Guide", tags: [replacement.id] });
  tombstoneDirectoryEntry(replicas.directory().doc, uuid);
  expect(startupInstructions(replicas)).toBe(STARTUP_ORIENTATION);
});

it("falls back to the plain orientation when local guidance discovery fails", async () => {
  const rig = await local();
  const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(rig.instance.replicas, "settings").mockImplementation(() => { throw new Error("local catalog unavailable"); });
  expect(startupInstructions(rig.instance.replicas)).toBe(STARTUP_ORIENTATION);
  expect(stderr.mock.calls.flat().join("\n")).toContain("could not build the startup guidance pointers");
});

it("allows every document mutation while guidance remains unread", async () => {
  const rig = await local();
  const guide = await rig.ok("create_doc", {
    title: "Unread guidance", description: "Do not require this read.",
  });
  const marker = createTagCatalogEntry(rig.instance.replicas.settings().doc, "guidance").id;
  await rig.ok("set_metadata", { uuid: guide.uuid, tags: [marker] });
  const target = await rig.ok("create_doc", {
    title: "Target", description: "Mutable fixture.", blocks: [
      { type: "paragraph", text: "First paragraph." }, { type: "paragraph", text: "Second paragraph." },
    ],
  });
  const { uuid } = target;
  const block = target.blocks[0];
  const called = new Set(["create_doc", "set_metadata"]);
  const write = async (name: string, args: Record<string, unknown>) => {
    const result = await rig.ok(name, args);
    expect(result, name).toMatchObject({ applied: true });
    called.add(name);
    return result;
  };
  const memory = (await write("save_memory", { operation_id: randomUUID(), title: "Unread guidance memory",
    description: "Memory writes have no guidance read gate.", text: "The original fact.", agent: "implementer" })).memory;
  await write("save_memory", { ...memory, operation_id: randomUUID(), text: "The corrected fact." });
  await write("archive_memory", { operation_id: randomUUID(), uuid: memory.uuid });
  await write("link_range", { uuid, block_id: block.id, start: 0, end: 5, doc_id: guide.uuid, rev: block.rev });
  await write("annotate", { uuid, block_id: target.blocks[1].id, start: 0, end: 6, text: "Comment" });
  await write("edit_block", { uuid, block_id: block.id, old_text: "First paragraph.", new_text: "Changed paragraph.", rev: block.rev });
  await write("insert_block", { uuid, blocks: [{ type: "paragraph", text: "Third paragraph." }] });
  await write("move_block", { uuid, block_ids: [block.id], after_block_id: target.blocks[1].id });
  await write("delete_block", { uuid, block_id: block.id });
  await write("update_data", { uuid, operations: [{ collection: "notes", schema: { version: 1, schema: { type: "object" } } }] });
  // Hub-owned revision writes reach their hub requirement without a guidance gate;
  // revision-tools covers successful writes against a team hub.
  for (const [name, args] of [
    ["name_revision", { uuid, name: "Reviewed" }],
    ["restore_revision", { uuid, revision: "earlier-revision" }],
  ] as const) {
    expect(await rig.call(name, args)).toMatchObject({ isError: true,
      payload: { error: "revisions_local_only", applied: false, partial: false, synced: false } });
    called.add(name);
  }
  const decision = await rig.ok("create_doc", { title: "A question", description: "Open proposal.", kind: "decision", status: "open" });
  await write("set_status", { uuid: decision.uuid, status: "withdrawn" });
  await write("archive_doc", { uuid });
  await write("restore_doc", { uuid });
  await rig.ok("archive_doc", { uuid });
  await write("delete_doc", { uuid });
  expect([...called].sort()).toEqual(tools.filter(({ writes }) => writes === "document").map(({ name }) => name).sort());
});
