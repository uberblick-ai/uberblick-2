import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { render } from "@uberblick/ablauf";
import { createTagCatalogEntry, parseScatterConfig, prepareChartView, setTags } from "@uberblick/schema";
import { parseWireframe } from "@uberblick/wireframe";
import { afterEach, expect, it, vi } from "vitest";
import { FAILURE_INSTRUCTIONS } from "../src/failures.js";
import { HelpCatalog } from "../src/help.js";
import { log } from "../src/log.js";
import { INTERNAL_RESOURCE_ERROR_MESSAGE } from "../src/resource-adapter.js";
import { FailingStore, TEST_SECRET, readBlocks, removeTempDirs, startServer, testConfig, toolNamed } from "./helpers.js";
import type { Rig } from "./helpers.js";

const concepts = ["orientation", "edit_doc", "decisions", "workspaces", "markdown", "ablauf", "wireframe", "data", "tools", "tool-contracts"];
const rigs: Rig[] = [];

async function local(config = testConfig(), store?: FailingStore): Promise<Rig> {
  const rig = await startServer(config, store);
  rigs.push(rig);
  return rig;
}

afterEach(async () => {
  vi.restoreAllMocks();
  for (const rig of rigs.splice(0)) await rig.close();
  removeTempDirs();
});

/** Extract the documented JSON itself so it can be checked as a caller would use it. */
function jsonSection(text: string, heading: string): any {
  const section = text.split(`## ${heading}\n`)[1]?.split("\n## ")[0];
  const json = section?.match(/```json\n([\s\S]*?)\n```/)?.[1];
  if (json === undefined) throw new Error(`Help has no JSON in its ${heading} section`);
  return JSON.parse(json);
}

it("teaches sentence values while MCP preserves source and reads values deliberately", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "data" });
  const section = text.split("### Values in sentences\n")[1]?.split("A `chart` block")[0];
  const source = section?.match(/:value\{[^\n]+\}/)?.[0];
  expect(source).toBeDefined();
  expect(JSON.parse(source!.slice(6))).toMatchObject({
    collection: "results", filter: { system: "Whisper turbo" }, field: "wer", format: "number", decimals: 1,
  });
  for (const rule of ["exactly one schema-valid record", "Required keys", "0 to 10",
    "paragraphs, headings, list items, quotes, callouts and ordinary table cells",
    "Inline code, link text, cards, Figma captions, footnote notes, decision answers and source blocks",
    "Absent, Null and Invalid", "Unreadable sources, missing collections, unusable collections, no matching record and several matching records",
    "no record is picked by position", "Hovering, selecting or focusing", "shown revision's data",
    "clipboard carries the stored source", "Use `get_data` to read the value itself"]) {
    expect(section, rule).toContain(rule);
  }
  expect((await rig.ok("get_help", { topic: "markdown" })).text)
    .toContain("[Structured data and views](uberblick://help/data)");
  const invalid = ':value{"collection":"results","filter":{},"field":"wer","label":"Keep as written"}';
  const created = await rig.ok("create_doc", {
    title: "Sentence values", description: "A deliberate data read.",
    blocks: [{ type: "paragraph", text: source }, { type: "paragraph", text: invalid }],
  });
  expect(created.blocks.every((block: Record<string, unknown>) => !Object.hasOwn(block, "chart"))).toBe(true);
  await rig.ok("update_data", {
    uuid: created.uuid, operations: [{ collection: "results", schema: { version: 1, schema: { type: "object" } },
      upsert: [{ id: "turbo", value: { system: "Whisper turbo", wer: 10 } }] }],
  });
  expect((await rig.ok("get_doc", { uuid: created.uuid })).blocks.map((block: { text: string }) => block.text))
    .toEqual([source, invalid]);
  expect((await rig.ok("get_data", { uuid: created.uuid, collection: "results" })).records)
    .toMatchObject([{ id: "turbo", value: { system: "Whisper turbo", wer: 10 } }]);
});

it("publishes a valid category-bar example and its private summary on every chart-writing help surface", async () => {
  const rig = await local();
  for (const topic of ["data", "create_doc", "insert_block", "edit_block"]) {
    const { text } = await rig.ok("get_help", { topic });
    const example = text.match(/\{"version":1,"type":"bar"[^\n`]*\}/)?.[0];
    expect(example, topic).toBeDefined();
    const view = prepareChartView(example!, null);
    expect(view.type, topic).toBe("bar");
    expect(view.projection.status, topic).toBe("collection-absent");
    for (const field of ["category", "stack", "orientation", "sort", "limit", "recordCount", "plottedCount", "warnings"]) {
      expect(text, `${topic}: ${field}`).toContain(field);
    }
    expect(text, topic).toContain("no record values");
    expect(text, topic).toContain("no numeric values");
  }
});

it("teaches a valid dot mapping, its row note and private summary on every chart-writing help surface", async () => {
  const rig = await local();
  for (const topic of ["data", "create_doc", "insert_block", "edit_block"]) {
    const { text } = await rig.ok("get_help", { topic });
    const example = text.match(/\{"version":1,"type":"dot"[^\n`]*\}/)?.[0];
    expect(example, topic).toBeDefined();
    const view = prepareChartView(example!, null);
    expect(view.type, topic).toBe("dot");
    expect(view.projection.status, topic).toBe("collection-absent");
    const mapping = JSON.parse(example!);
    expect(mapping).toMatchObject({ connect: true, note: "change", y: [{ field: "wer_old" }, { field: "wer_today" }] });
    for (const guidance of ["connect: true needs exactly two series", "first is hollow", "second filled",
      "compact JSON, never markup", "no record values or note text", "recordCount", "plottedCount", "warnings",
      "series field with no numeric values", "orientation, stack, a series note", "usable plot"]) {
      expect(text, `${topic}: ${guidance}`).toContain(guidance);
    }
  }
});

it("teaches group colours and overflow separately for bars and dots on every chart-writing help surface", async () => {
  const rig = await local();
  for (const topic of ["data", "create_doc", "insert_block", "edit_block"]) {
    const { text } = await rig.ok("get_help", { topic });
    const barHelp = topic === "data" ? text.split("### Category bar charts\n")[1]?.split("### Dot plots\n")[0]
      : text.split("For named categories use type bar")[1]?.split("For named categories whose values")[0];
    const dotHelp = topic === "data" ? text.split("### Dot plots\n")[1]?.split("### Scatter plots\n")[0]
      : text.split("For named categories whose values sit far from zero use type dot")[1];
    for (const [type, section] of [["bar", barHelp], ["dot", dotHelp]]) {
      for (const guidance of ["Optional group is a non-empty field name", "With exactly one series", "up to 8 distinct group values",
        "both themes", "group legend instead of the series legend", "never sort or record order", "Absent or null groups use a neutral style",
        "more than 8 group values", "as if no group were mapped", "diagnostic and write-summary warning name the group field",
        "data-table text cell", "text alternative names the group field", "accessible name stays unchanged"]) {
        expect(section, `${topic}: ${type}: ${guidance}`).toContain(guidance);
      }
    }
  }
});

it("lists every concept and registered tool once, with the same Markdown through both read routes", async () => {
  const rig = await local();
  const { tools } = await rig.client.listTools();
  const { topics } = await rig.ok("get_help");
  expect(topics.find(({ id }: { id: string }) => id === "decisions")?.description)
    .toContain("When to create a decision record");
  expect(topics.map(({ id }: { id: string }) => id).sort()).toEqual(
    [...concepts, ...tools.map(({ name }) => name)].sort(),
  );
  const resources = (await rig.client.listResources()).resources
    .filter(({ uri }) => uri.startsWith("uberblick://help/"));
  expect(resources.map(({ uri, title, description, mimeType }) => ({
    id: uri.slice("uberblick://help/".length), uri, title, description, mimeType,
  }))).toEqual(topics.map((topic: object) => ({ ...topic, mimeType: "text/markdown" })));

  for (const { id, title, description, uri } of topics) {
    expect(title.length).toBeGreaterThan(0);
    expect(description.length).toBeGreaterThan(0);
    expect(uri).toBe(`uberblick://help/${id}`);
    const help = await rig.ok("get_help", { topic: id });
    expect(help).toMatchObject({ topic: id, title, description, uri, text: expect.any(String) });
    expect(help.text.length).toBeGreaterThan(0);
    expect(help.text, id).not.toMatch(/set_(title|description|tldr|tags|links|changelog_suggestion)\b/);
    expect((await rig.client.readResource({ uri })).contents).toEqual([
      { uri, mimeType: "text/markdown", text: help.text },
    ]);
  }
});

it.each(["get_doc", "list_docs"])("describes %s timestamps as ISO 8601 UTC", async (topic) => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic });
  expect(text).toContain("ISO 8601 UTC");
  expect(text).toContain("2026-10-21T18:36:13.213Z");
  expect(text).not.toContain("epoch milliseconds");
  const tool = (await rig.client.listTools()).tools.find(({ name }) => name === topic);
  expect(tool?.description).toContain("ISO 8601 UTC");
});

it("documents searchable code languages on every search help surface and excludes record values", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "search" });
  const tool = (await rig.client.listTools()).tools.find(({ name }) => name === "search")!;
  const query = tool.inputSchema.properties?.query as { description?: string };
  for (const description of [tool.description, query.description, text]) {
    expect(description).toContain("code block languages");
  }
  expect(text).toContain("`chart` and `terminal`");
  expect(text).toContain("`ts` does not match `typescript`");
  expect(text).toContain("Record values are not searched");
  expect((await rig.ok("get_help", { topic: "data" })).text).toContain("not record values");
});

it("teaches deliberate catalog creation, explicit guidance editing and sparse document tagging", async () => {
  const rig = await local();
  for (const topic of ["list_tags", "create_tag", "edit_tag"]) {
    const { text } = await rig.ok("get_help", { topic });
    for (const rule of [
      "Read list_tags and check `complete` first", "guidance for LLMs on when to apply a tag",
      "Reuse existing meanings", "small vocabulary", "lasting, reusable subjects or purposes",
      "one-off task, file, issue or version tags", "only tags that improve discovery",
      "leaving a document untagged is valid",
    ]) expect(text, `${topic}: ${rule}`).toContain(rule);
    expect(text).not.toContain("MCP cannot curate");
  }
  const { text: create } = await rig.ok("get_help", { topic: "create_tag" });
  for (const rule of [
    "trim surrounding whitespace", "lowercase letters", "at most 30 characters",
    "at most 300 characters after trimming", "without a duplicate or a description change",
    "Creation changes no document's assignments", "Unknown assignments still refuse",
    "`complete: false`", "converges with an unseen tag", "deleted elsewhere",
  ]) expect(create, rule).toContain(rule);
  const { text: edit } = await rig.ok("get_help", { topic: "edit_tag" });
  for (const rule of [
    "keeping its name, identity and document assignments", "required `description`",
    "null to clear it", "Blank text also clears it", "no further effect",
    "Unknown or deleted ids", "editing never creates a tag",
  ]) expect(edit, rule).toContain(rule);
  for (const text of [create, edit]) {
    for (const rule of [
      "no hub or sign-in", "workspace-admin", "offline settings handling",
      "hub checks authority when the change arrives", "hub's settings restored",
      "MCP access grants no extra rights", "`applied`, `synced` and `hub`",
      "never reported as `synced: true`",
    ]) expect(text, rule).toContain(rule);
  }
  const { text: workspaces } = await rig.ok("get_help", { topic: "workspaces" });
  expect(workspaces).toContain("`create_tag` creates a missing category");
  expect(workspaces).toContain("`edit_tag` explicitly replaces or clears");
  expect(workspaces).toContain("leaving a document untagged is valid");
  expect(workspaces).not.toContain("MCP cannot curate");
});

it.each(["delete_doc", "archive_doc", "unpin_doc"])("explains record and topic deletion in %s help and description", async (topic) => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic });
  const description = (await rig.client.listTools()).tools.find(({ name }) => name === topic)?.description;
  for (const prose of [text, description]) {
    expect(prose).toContain("topic: true");
    expect(prose).toContain("first record");
    expect(prose).toContain("joined after archiving");
    expect(prose).toMatch(/restore/);
    expect(prose).toMatch(/archiv[\w ]+again/);
    expect(prose).toMatch(/one (?:archived )?(?:decision )?record/);
    expect(prose).not.toContain("cannot be deleted on its own yet");
  }
});

it("points Markdown authors to Ablauf help, its play sections and the diagnostics every drawing write returns", () => {
  const help = new HelpCatalog();
  const markdown = help.read("markdown").text;
  expect(markdown).toContain("[Ablauf diagrams](uberblick://help/ablauf)");
  expect(markdown).not.toContain("github.com/uberblick-ai/ablauf");
  expect(markdown).toContain("flows and sequences may end with one or more `play` sections");
  expect(markdown).toContain("flow, fan-out or sequence source");
  expect(help.read("ablauf").description).toContain("flow, fan-out and sequence diagrams");
  const ablauf = help.read("ablauf").text.replace(/\s+/g, " ");
  expect(ablauf).toContain("## Flow playback");
  expect(ablauf).toContain("stays whole and undimmed until the reader presses Play");
  expect(ablauf).toContain("scenario tabs, step controls and captions appear with the drawing");
  expect(ablauf).toContain("Play starts the selected scene; its end returns the whole figure");
  expect(ablauf).toContain("Expand opens ablauf's full-screen viewer");
  expect(ablauf).not.toContain("plays once on its own");
  expect(ablauf).toContain("## Sequence");
  expect(ablauf).toContain("Sequences accept the same `play` sections as flows");
  expect(ablauf).toContain("Targets are positive decimal message numbers");
  expect(ablauf).not.toContain("sequence playback is not supported yet");
  const entry = fileURLToPath(import.meta.resolve("@uberblick/ablauf"));
  const { version } = JSON.parse(readFileSync(join(dirname(entry), "..", "package.json"), "utf8"));
  expect(ablauf).toContain(`https://github.com/uberblick-ai/ablauf/blob/v${version}/docs/PRIMER.md`);
  const sequence = help.read("ablauf").text.match(/```ablauf\n(sequence v0[\s\S]*?)\n```/)?.[1];
  expect(sequence).toBeDefined();
  const drawing = render(sequence!);
  expect(drawing.diagnostics).toEqual([]);
  expect(drawing.timelines).toHaveLength(1);
  expect(ablauf).toContain("answers with a `drawing` summary for it");
  expect(ablauf).toContain("The check never refuses the write.");
});

it("teaches the installed wireframe format, with every example parsing cleanly", () => {
  const help = new HelpCatalog();
  expect(help.read("markdown").text).toContain("[Wireframes](uberblick://help/wireframe)");
  const wireframe = help.read("wireframe").text;
  // A format change in a new package version must reach this topic too.
  const entry = fileURLToPath(import.meta.resolve("@uberblick/wireframe"));
  const { version } = JSON.parse(readFileSync(join(dirname(entry), "..", "package.json"), "utf8"));
  expect(wireframe).toContain(`\`@uberblick/wireframe\` ${version}`);
  const examples = [...wireframe.matchAll(/```wireframe\n([\s\S]*?)\n```/g)].map((match) => match[1]!);
  expect(examples.length).toBeGreaterThanOrEqual(3);
  for (const source of examples) expect(parseWireframe(source).diagnostics, source).toEqual([]);
  expect(wireframe.replace(/\s+/g, " ")).toContain("answers with a `drawing` summary for it");
});

it("documents move preservation, refusal recovery and the full concurrent-edit limit", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "move_block" });
  for (const rule of [
    "blocks need not be adjacent", "id, type, attributes, content, inline marks and rev",
    "threads, replies and resolution are unchanged", "first marked block in document order",
    "`block_not_found`", "`duplicate_block_id`", "`move_target_in_selection`",
    "These validation and content-lock refusals write nothing", "one document update", "no document update is written",
    "before receiving the move is dropped", "offline edits synced later",
    "dropped new comment keeps its thread", "`range: null`", "orphaned comment in the web",
  ]) expect(text.replace(/\s+/g, " "), rule).toContain(rule);
  const editing = await rig.ok("get_help", { topic: "edit_doc" });
  expect(editing.text).toContain("`move_block` reorders existing blocks");
});

it("refuses unknown topics through the tool failure contract and the resource-not-found protocol error", async () => {
  const rig = await local();
  const { topics } = await rig.ok("get_help");
  const topic = "no-such-help-topic";
  const refused = await rig.call("get_help", { topic });
  expect(refused).toMatchObject({ isError: true, payload: {
    error: "unknown_help_topic", topics: topics.map(({ id }: { id: string }) => id),
    message: expect.any(String), recoveryClass: "manual", recovery: expect.any(String),
  } });
  for (const key of ["applied", "partial", "synced"]) expect(refused.payload).not.toHaveProperty(key);
  const uri = `uberblick://help/${topic}`;
  await expect(rig.client.readResource({ uri })).rejects.toMatchObject({
    code: -32002, data: { uri }, message: `MCP error -32002: MCP error -32002: Resource not found: ${uri}`,
  });
});

it.each(["list", "read"] as const)("contains an unexpected help resource %s failure and logs its original cause", async (route) => {
  const rig = await local();
  const cause = new Error("Private database path: /private/workspace.sqlite; SELECT secret FROM records");
  const reported = vi.spyOn(log, "error");
  const stderr = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(HelpCatalog.prototype, route === "list" ? "list" : "get").mockImplementation(() => {
    throw cause;
  });

  const response = route === "list"
    ? rig.client.listResources()
    : rig.client.readResource({ uri: "uberblick://help/orientation" });
  await expect(response).rejects.toMatchObject({
    code: -32603,
    message: `MCP error -32603: ${INTERNAL_RESOURCE_ERROR_MESSAGE}`,
    data: undefined,
  });
  expect(reported).toHaveBeenCalledWith("resource call failed", cause);
  expect(stderr).toHaveBeenCalledWith(expect.stringContaining(cause.stack!));
});

it("renders each tool's prose with an accepted example and owning-topic links, without repeating its schemas", async () => {
  const rig = await local();
  const { tools } = await rig.client.listTools();
  const validator = new AjvJsonSchemaValidator();
  const index = (await rig.ok("get_help", { topic: "tools" })).text;
  for (const tool of tools) {
    const { text } = await rig.ok("get_help", { topic: tool.name });
    expect(text, tool.name).toContain(tool.title);
    expect(text, tool.name).not.toMatch(/## (Arguments|Output)/);
    expect(text, `${tool.name} loses its tool-specific prose`).toContain(toolNamed(tool.name).details ?? tool.description);
    const checked = validator.getValidator(tool.inputSchema as any)(jsonSection(text, "Example"));
    expect(checked.valid, `${tool.name}: ${checked.errorMessage ?? "invalid example"}`).toBe(true);
    const related = text.split("## Related\n")[1] ?? "";
    expect(related, tool.name).toContain("uberblick://help/tool-contracts");
    expect(index, tool.name).toContain(`uberblick://help/${tool.name}`);
  }
  for (const [tool, topic] of [
    ["set_metadata", "workspaces"], ["get_sidebar", "workspaces"],
    ["edit_block", "edit_doc"], ["create_doc", "decisions"], ["set_status", "decisions"],
    ["get_data", "data"], ["update_data", "data"], ["export_markdown", "markdown"],
  ]) {
    expect((await rig.ok("get_help", { topic: tool })).text.split("## Related\n")[1])
      .toContain(`uberblick://help/${topic}`);
  }
});

it("creates, ticks and re-indents checklist items using the published help examples", async () => {
  const rig = await local();
  const createHelp = await rig.ok("get_help", { topic: "create_doc" });
  const created = await rig.ok("create_doc", jsonSection(createHelp.text, "Example"));
  const seed = (await rig.ok("get_doc", { uuid: created.uuid })).blocks[0];
  expect(seed).toMatchObject({ type: "list-item", list: "unchecked", indent: 0 });

  const insertHelp = await rig.ok("get_help", { topic: "insert_block" });
  const inserted = await rig.ok("insert_block", {
    ...jsonSection(insertHelp.text, "Example"), uuid: created.uuid, after_block_id: seed.id,
  });
  const [insertedRead] = await readBlocks(rig, created.uuid, inserted.blocks);
  expect(insertedRead).toMatchObject({ type: "list-item", list: "unchecked", indent: 2 });

  const editHelp = await rig.ok("get_help", { topic: "edit_block" });
  const edited = await rig.ok("edit_block", {
    ...jsonSection(editHelp.text, "Example"), uuid: created.uuid,
    block_id: inserted.blocks[0].id, rev: inserted.blocks[0].rev,
  });
  expect(edited.block).toEqual({ id: inserted.blocks[0].id, rev: expect.any(String) });
  expect(edited.block.rev).not.toBe(inserted.blocks[0].rev);
  expect((await rig.ok("get_doc", { uuid: created.uuid })).blocks).toEqual([seed, { ...insertedRead, list: "checked", indent: 1, rev: edited.block.rev }]);
  const markdown = (await rig.ok("get_help", { topic: "markdown" })).text;
  for (const guidance of ['list: "unchecked"', 'list: "checked"', "- [ ] item", "- [x] item", "- [X] item", "1. [ ] item"])
    expect(markdown).toContain(guidance);
});

it("advertises the server identity and instructions in initialize", async () => {
  const rig = await local();
  expect({
    serverInfo: rig.client.getServerVersion(),
    instructions: rig.client.getInstructions(),
  }).toMatchInlineSnapshot({ instructions: expect.any(String) }, `
    {
      "instructions": Any<String>,
      "serverInfo": {
        "name": "uberblick",
        "title": "Uberblick",
        "version": "0.0.0",
        "websiteUrl": "https://github.com/uberblick-ai/uberblick-2",
      },
    }
  `);
  expect(rig.client.getInstructions()?.trim()).toBeTruthy();
});

it("serves the short startup orientation verbatim and directs clients to the complete help catalog", async () => {
  const rig = await local();
  const instructions = rig.client.getInstructions()!;
  const corpusOrientation = "Uberblick holds pages, decisions and agent memories. " +
    "Before work and whenever looking for memory, call `get_memories` with your agent name and repository; read them with `get_doc`. " +
    "Write memories with `save_memory` and `archive_memory`. " +
    "Before changes, search and read relevant pages and decisions with `get_doc`. " +
    "Ask before building against a decision in force. " +
    "`list_docs` lists regular pages; `kind: \"decision\"` lists decision topics. " +
    "Read `get_help(edit_doc)` before document writes; follow failure recovery. Corpus holds conventions.";
  expect(instructions.replace(/\s+/g, " ")).toContain(corpusOrientation);
  // Some clients repeat the instructions in every tool's description.
  expect(instructions.length).toBeLessThanOrEqual(700);
  expect((await rig.ok("get_help", { topic: "orientation" })).text).toBe(instructions);
  for (const id of concepts) expect(instructions).toContain(id);
  expect(instructions).toContain("uberblick://help/{topic}");
  expect(instructions).not.toContain(FAILURE_INSTRUCTIONS);
  expect(instructions).not.toContain("recoveryClass");
});

it("keeps every topic workspace-independent and reads help without settling or opening replicas", async () => {
  const empty = await local(testConfig({ authSecret: TEST_SECRET }));
  const workspace = await local(testConfig({ workspaceId: randomUUID() }));
  const secret = "PRIVATE_WORKSPACE_HELP_MUST_NOT_INCLUDE_THIS";
  const doc = await workspace.ok("create_doc", {
    title: secret, description: secret, blocks: [{ type: "paragraph", text: secret }],
  });
  const tag = createTagCatalogEntry(workspace.instance.replicas.settings().doc, "guidance");
  setTags(workspace.instance.replicas.replica(doc.uuid).doc, [tag.id]);
  const before = workspace.instance.store.logSize();
  const catalog = await empty.ok("get_help");
  expect(await workspace.ok("get_help")).toEqual(catalog);

  // Any accidental access is a hard failure, even if it would read a cached
  // replica successfully. The workspace has unread guidance.
  const spies = ["settle", "refresh", "directory", "settings", "sidebar", "replica"] as const;
  for (const rig of [empty, workspace]) {
    for (const method of spies) {
      vi.spyOn(rig.instance.replicas, method).mockImplementation(() => {
        throw new Error(`Static help must not access replicas.${method}`);
      });
    }
  }
  expect(await workspace.ok("get_help")).toEqual(catalog);
  for (const { id, uri } of catalog.topics) {
    const help = await empty.ok("get_help", { topic: id });
    expect(await workspace.ok("get_help", { topic: id })).toEqual(help);
    expect(help.text).not.toContain(secret);
    expect(help.text).not.toContain(doc.uuid);
    expect(help.text).not.toMatch(/guidance_required|guidance briefing|ten-minute lease|uberblick:\/\/doc\//);
    expect(await workspace.client.readResource({ uri })).toEqual(await empty.client.readResource({ uri }));
  }
  for (const rig of [empty, workspace]) {
    for (const method of spies) expect(rig.instance.replicas[method]).not.toHaveBeenCalled();
  }
  expect(workspace.instance.store.logSize()).toBe(before);
});

it("keeps help readable after a persistence failure quarantines ordinary replica reads", async () => {
  const config = testConfig();
  const store = new FailingStore(config.databasePath, config.workspaceId);
  const rig = await local(config, store);
  const catalog = await rig.ok("get_help");
  const doc = await rig.ok("create_doc", { title: "Persistence fixture", description: "A refused write." });
  store.failing = true;
  expect((await rig.call("set_metadata", { uuid: doc.uuid, title: "Refused" })).payload.error)
    .toBe("persistence_failed");
  expect((await rig.call("get_doc", { uuid: doc.uuid })).payload.error).toBe("persistence_failed");
  expect(await rig.ok("get_help")).toEqual(catalog);
  for (const { id, uri } of catalog.topics) {
    const { text } = await rig.ok("get_help", { topic: id });
    expect((await rig.client.readResource({ uri })).contents[0]).toMatchObject({ text });
  }
});

it("documents the table mapping through both help routes and accepts its source as ordinary chart text", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "data" });
  const section = text.split("### Data tables\n")[1];
  const source = section?.match(/```json\n([\s\S]*?)\n```/)?.[1];
  expect(source).toBeDefined();
  expect(JSON.parse(source!)).toMatchObject({
    version: 1, type: "table", collection: "observations",
    columns: [
      { field: "day", label: "Day", format: "date" },
      { field: "count", label: "Count", format: "number", decimals: 0, bar: true },
      { field: "run_h", label: "Run time", format: "number", unit: "h", decimals: 1 },
      { field: "url", format: "link" },
    ],
    sort: { field: "day", direction: "desc" },
  });
  expect(JSON.parse(source!)).not.toHaveProperty("pageSize");
  expect(section).toContain("Without limit, every valid record appears in one continuous native table");
  expect(section).toContain("Generated from document data · read-only");
  expect(section).toContain("never affect display; omit pageSize from new mappings");
  expect(section).not.toContain("Page controls");
  expect(section).not.toContain("paging stays available");
  const created = await rig.ok("create_doc", {
    title: "Help table example", description: "A synthetic help example.",
    blocks: [{ type: "chart", text: source }],
  });
  expect((await rig.ok("get_doc", { uuid: created.uuid })).blocks[0]).toMatchObject({ type: "chart", text: source });
  expect((await rig.client.readResource({ uri: "uberblick://help/data" })).contents[0]).toMatchObject({ text });
  const insertHelp = await rig.ok("get_help", { topic: "insert_block" });
  const constraints = insertHelp.text.split("## Example\n")[0];
  for (const help of [text, constraints]) {
    for (const guidance of [
      "Optional height is a whole number from 100 to 600 pixels",
      "In overlay it sizes the drawing, including axes and legend, excluding the caption row and notices",
      "in panels it sizes each plot below its label and latest value",
      "Without height, overlay stays at 2:1 between 200 and 300 pixels, and each panel plot stays at 150 pixels",
      "layout and height are invalid for table mappings",
      "has exactly two keys: fields, a non-empty list of distinct field names, and better, lower or higher",
      "Each field must be displayed by at least one column",
      "every column displaying it must have format number and no bar",
      "Missing or unknown shade keys, empty or duplicate fields, undisplayed fields, non-number or bar columns, and other better values make the mapping invalid",
      "Selected columns share one scale from the lowest to highest numeric value among the shown rows",
      "With better lower, the lowest value is faintest and the highest strongest; better higher reverses that",
      "Both themes use one hue, with every number readable and equal values shaded equally",
      "Absent, null and invalid values keep their markers without shade; unlisted columns stay unchanged",
      "Shading never changes a value, its text or its sort order",
    ]) expect(help, guidance).toContain(guidance);
  }
  for (const guidance of [
    '"type":"table"', "one to thirty ordered columns", "text (default), number, date or link",
    "Only number accepts unit (a suffix) and decimals (an integer from zero to ten)",
    "Only table columns with format number accept bar: true", '{"max":N} whose only key is max',
    "finite number greater than zero", "False, null, empty objects, nonpositive maxima, extra keys, other formats and scatter details are invalid",
    "largest absolute numeric value among the shown rows", "header sorting cannot", "max fixes that scale",
    "all bars share a middle zero line", "zero has no visible bar", "Screen readers and copied text get only the number",
    "sort (one column field, direction asc or desc)", "supplies only the table's accessible name",
    "Without limit, every valid record appears in one continuous native table", "Generated from document data · read-only",
    "Open table source appears on hover or keyboard focus and stays reachable without hover",
    "Unknown mapping keys and options are invalid", "never write collection records",
  ]) expect(constraints, guidance).toContain(guidance);
  const insertSource = constraints?.match(/`(\{"version":1,"type":"table"[^`]+)`/)?.[1];
  expect(insertSource).toBeDefined();
  expect(JSON.parse(insertSource!).columns[1]).toMatchObject({ format: "number", bar: true });
  expect(JSON.parse(insertSource!)).not.toHaveProperty("pageSize");
  expect((await rig.client.readResource({ uri: "uberblick://help/insert_block" })).contents[0])
    .toMatchObject({ text: insertHelp.text });
});

it("describes per-point notes through data and chart-block help", () => {
  const help = new HelpCatalog();
  for (const topic of ["data", "insert_block"]) {
    const text = topic === "data" ? help.read(topic).text : toolNamed(topic).details!;
    for (const guidance of [
      "Each y series optionally accepts note, a literal top-level field name under the same rules as field",
      "A non-empty string note on a plotted point",
      "short, muted single-line label above it or outside its bar's end",
      "truncated with an ellipsis when long",
      "full text after all value lines, in mapping order",
      "Unusually long notes can be clipped by compact chart tooltips",
      "Absent, null, empty and non-string notes add nothing",
      "Notes are plain text and never change values, axes, legend entries, reference lines, diagnostics, the text alternative or mapping-write summaries",
      "A series note is invalid on x and in scatter, category-bar, dot and table mappings",
    ]) expect(text, `${topic}: ${guidance}`).toContain(guidance);
  }
});

it("teaches valid scatter mappings and value-free write summaries through data and insert help", () => {
  const help = new HelpCatalog();
  const data = help.read("data").text;
  const scatter = data.split("### Scatter plots\n")[1]?.split("### Data tables\n")[0];
  const source = scatter?.match(/```json\n([\s\S]*?)\n```/)?.[1];
  expect(source).toBeDefined();
  expect(parseScatterConfig(source!)).toMatchObject({ ok: true, config: {
    type: "scatter", label: "name", group: "tier", diagonal: true,
    x: { reference: [25, 50] },
    y: { lower: "quality_low", upper: "quality_high", range: [0, 100], reference: 80 },
    details: [{ field: "sample_size", format: "number" }, { field: "source", format: "link" }],
  } });
  const insert = toolNamed("insert_block").details!;
  const insertSource = insert.match(/`(\{"version":1,"type":"scatter"[^`]+)`/)?.[1];
  expect(insertSource).toBeDefined();
  expect(parseScatterConfig(insertSource!)).toMatchObject({ ok: true, config: {
    x: { reference: [25, 50] }, y: { reference: 80 }, diagonal: true,
  } });
  for (const text of [scatter, insert]) {
    expect(text).toContain("recordCount");
    expect(text).toContain("plottedCount");
    expect(text).toContain("without record values");
    expect(text).toMatch(/warning nam(?:es|ing) the group field/);
    expect(text).toContain("layout, limit, missing");
    expect(text).not.toContain("layout, limit, missing, reference");
    for (const guidance of [
      "reference is one finite number or a list of up to 8 finite numbers",
      "an empty list draws nothing",
      "non-number or non-finite entries and lists longer than 8 are invalid",
      "Each distinct reference draws one neutral dashed line",
      "vertical for x, horizontal for y",
      "tick number format and unit",
      "References widen their own axis with or without range",
      "Line, category-bar and dot series still accept only one finite reference number",
      "diagonal is true or false; false behaves like an absent key",
      "x = y through the plotted area wherever the axis ranges overlap",
      "without changing either range",
      "no legend entry or selection target",
      "point labels, the text alternative, diagnostics or mapping-write summaries",
    ]) expect(text, guidance).toContain(guidance);
    expect(text).toContain("record-id order");
  }
});
