import { getBlockInline, INLINE_ICONS, parseTableConfig, prepareChartView, validateCollectionSchema } from "@uberblick/schema";
import { afterEach, expect, it, vi } from "vitest";

import { readBlocks, removeTempDirs, startServer, testConfig, toolNamed, type FailingStore } from "./core-helpers.js";
import type { Rig } from "./core-helpers.js";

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

it("directs agents to discover scoped memories at startup and whenever looking for memory", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "orientation" });
  expect(text).toContain("Before work and memory lookups");
  expect(text).toContain("call `get_memories` with agent, repository, runtime, os and session");
  expect(toolNamed("get_memories").description).toContain("Before starting work and whenever you look for a memory");
  expect(toolNamed("get_memories").description).toContain("with your agent name, repository, runtime, os and session");
  expect(text).toContain("Write memories with `save_memory` and `archive_memory`");
});

it("teaches memory-only writes, version recovery and the permanent-deletion replay exception", () => {
  const save = toolNamed("save_memory").details!;
  for (const instruction of ["literal plain text", "not parsed as Markdown", "stale_memory", "currentMemory",
    "new operation_id", "after settling with the hub", "has not arrived", "Similar", "archive_memory",
    "operation_id_conflict", "Permanent deletion overrides replay", "doc_deleted", "similar_memories", "up to five",
    "write records no result"])
    expect(save, instruction).toContain(instruction);
  const archive = toolNamed("archive_memory").details!;
  for (const instruction of ["memory_required", "restore_doc", "MCP restart", "operation_id_conflict", "doc_deleted", "write records no result"])
    expect(archive, instruction).toContain(instruction);
  const memories = toolNamed("get_memories").details!;
  expect(memories).toContain("Create, replace and confirm memories with save_memory");
  expect(memories).toContain("merge into the returned currentMemory");
});

it("teaches memory trace attribution, confirmation and directory limits", () => {
  const save = toolNamed("save_memory").details!;
  expect(save).toContain("Name `source` on every call");
  expect(save).toContain("A delivery run names its assigned issue or pull request and run identifier");
  expect(save).toContain("an interactive session names the issue or pull request it works on");
  expect(save).toContain("When you rely on a memory and find it still true, confirm it");
  expect(save).toContain("`confirm: true`, `uuid`, the `version` you read and your source");
  expect(save).toContain("Omit title, description, text and all scope fields");
  expect(save).toContain("title, description, text, scope, version, content source and updatedAt stay unchanged");
  expect(toolNamed("archive_memory").details).toContain("Supply `source` on every archive");
  expect(toolNamed("get_memories").details).toContain("may predate later edits through other tools or clients");
  expect(toolNamed("get_doc").details).toContain("omitted if their recorded version no longer matches the current memory");
});

it("documents decision approval authority and zoned answer-time guidance", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "decisions" });
  expect(text).toContain("Where workspace rules permit, the first record may become `decided` as an `agentStance`");
  expect(text).toContain("To confirm an existing agent stance after a person accepts its current answer:");
  expect(text).toContain("Use the actual attribution; confirmation keeps the record `decided` and clears its agent-stance marker.");
  expect(text).toContain("`approvalChanged: true`: the current content differs from what was approved.");
  expect(text).toContain("Record approval again only when a person accepts that current content.");
  expect(text).toContain("`when` is an ISO 8601 date-time with a time zone");
  expect(text).toContain("`2026-10-24T10:55:00Z`");
  expect(text).toContain("pass the current time if the answer was given just now");
  expect(text).toContain("normalises it to UTC");
});

it("distinguishes visible decision history descriptions from regular-page discovery text", async () => {
  const rig = await local();
  const { text: decisions } = await rig.ok("get_help", { topic: "decisions" });
  expect(decisions).toContain("Title, description, tags, links and comments stay editable after the record is decided");
  expect(decisions).toContain("The description is a short line on why this answer was chosen or what changed; people see it in the topic's history.");

  for (const topic of ["workspaces", "edit_doc"]) {
    const { text } = await rig.ok("get_help", { topic });
    expect(text).toMatch(/[Rr]egular page[s, ]/);
    expect(text).toContain("keyword list is fine");
    expect(text).toContain("short line on why this answer was chosen or what changed");
    expect(text).toContain("topic's history");
    expect(text).not.toContain("Only agents read the description");
    expect(text).not.toContain("`description` is read only by agents");
  }
});

it("documents the closed version-1 data vocabulary and demonstrates a schema the validator accepts", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "data" });
  for (const keyword of [
    "type", "properties", "required", "additionalProperties", "items", "enum", "const",
    "minimum", "maximum", "minLength", "maxLength", "minItems", "maxItems",
  ]) expect(text, keyword).toContain(keyword);
  for (const type of ["object", "array", "string", "number", "integer", "boolean", "null"]) {
    expect(text, type).toContain(type);
  }
  const example = text.match(/```json\n([\s\S]*?)\n```/)?.[1];
  expect(example).toBeDefined();
  expect(() => validateCollectionSchema(JSON.parse(example!))).not.toThrow();
});

it("teaches table-only numeric bars and shades, their scales and invalid forms in the data help", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "data" });
  for (const guidance of [
    "Only table columns with format number accept", '{"max":N}',
    "whose only key is max", "finite number greater than zero",
    "False, null, empty objects, nonpositive maxima, extra keys, other formats and scatter details are invalid",
    "largest absolute numeric value among the shown rows", "header sorting cannot", "max fixes that scale",
    "all bars share a middle zero line", "zero has no visible bar", "Screen readers and copied text get only the number",
    "has exactly two keys: fields, a non-empty list of distinct field names, and better, lower or higher",
    "every column displaying it must have format number and no bar",
    "Missing or unknown shade keys, empty or duplicate fields, undisplayed fields, non-number or bar columns, and other better values make the mapping invalid",
    "Selected columns share one scale from the lowest to highest numeric value among the shown rows",
    "With better lower, the lowest value is faintest and the highest strongest; better higher reverses that",
    "Both themes use one hue, with every number readable and equal values shaded equally",
    "Absent, null and invalid values keep their markers without shade; unlisted columns stay unchanged",
    "Shading never changes a value, its text or its sort order",
  ]) expect(text, guidance).toContain(guidance);
  const source = text.match(/\{"version":1,"type":"table"[^`\n]+/)?.[0];
  expect(source).toBeDefined();
  expect(parseTableConfig(source!)).toMatchObject({ ok: true, config: {
    columns: expect.arrayContaining([{ field: "count", label: "Count", format: "number", bar: true, decimals: 0 }]),
  } });
  const shade = text.match(/\{"fields":\["error_a","error_b"\],"better":"lower"\}/)?.[0];
  expect(shade).toBeDefined();
  expect(parseTableConfig(JSON.stringify({
    version: 1, type: "table", collection: "errors",
    columns: [{ field: "error_a", format: "number" }, { field: "error_b", format: "number" }],
    shade: JSON.parse(shade!),
  }))).toMatchObject({ ok: true, config: { shade: { fields: ["error_a", "error_b"], better: "lower" } } });
});

it("teaches exact primitive view filters and selected counts in data and chart-writing help", async () => {
  const rig = await local();
  for (const topic of ["data", "create_doc", "insert_block", "edit_block"]) {
    const text = topic === "data" ? (await rig.ok("get_help", { topic })).text : toolNamed(topic).details!;
    for (const guidance of [
      "Line, scatter, category-bar, dot and table mappings accept optional", "an object with at least one entry",
      "string, finite number, boolean or null", "JSON type and value exactly", "strings compare exactly and nothing is coerced",
      "An absent field never matches, even null", "Empty objects, non-objects, array or object values are invalid configurations",
      "filter field ruled out by the collection schema is incompatible", "diagnostics use only selected records",
      "8 of 16 records", "limit and cap notices count within that selection",
      "No matches show a distinct no-records message and summary warning", "count only selected records",
    ]) expect(text, `${topic}: ${guidance}`).toContain(guidance);
    expect(text, topic).toMatch(/recordCount`? remains the collection total/);
    const filter = text.match(/\{"reference":"baseline-a"\}/)?.[0];
    expect(filter, topic).toBeDefined();
    const view = prepareChartView(JSON.stringify({ version: 1, type: "table", collection: "scores",
      filter: JSON.parse(filter!), columns: [{ field: "count", format: "number" }],
    }), null);
    expect(view.projection.status, topic).toBe("collection-absent");
  }
});

it("documents inline icon names, source preservation, card labels and literal MCP emoji names", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "markdown" });
  for (const name of Object.keys(INLINE_ICONS)) expect(text).toContain(`\`:${name}:\``);
  for (const rule of [
    "`:name:`", "lowercase kebab case", "`:rocket:`", "literal, unchanged text",
    "code, terminal and chart source never render icons", "Markdown import/export keep the literal",
    "button: [:claude: Discuss with Claude](claude://code/new?prompt=Review)",
    "Write emoji as characters", "MCP never converts `:name:` to emoji",
    "`:smiley:` and `:rocket:` remain literal",
    "quotes, callouts, table cells",
  ]) expect(text, rule).toContain(rule);
});

it("teaches toggle heading syntax, section boundaries, visibility and prefix-preserving edits", async () => {
  const rig = await local();
  const edit = await rig.ok("get_help", { topic: "edit_doc" });
  const essentials = edit.text.split("## Markdown essentials\n")[1]?.split("\n## ")[0];
  expect(essentials).toContain("`## > Title` is a toggle heading whose section starts collapsed; see `markdown` for details.");

  const { text } = await rig.ok("get_help", { topic: "markdown" });
  const toggles = text.split("## Toggle headings\n")[1]?.split("\n## Callouts\n")[0];
  expect(toggles).toBeDefined();
  for (const rule of [
    "heading whose text starts with `> `", "a `>` and a space", "Markdown import, use an ATX heading",
    "    ## > Title\n    > quoted text",
    "first line is a toggle heading; the second is a quote block, not a heading",
    "Over MCP, use a `heading` block whose `text` starts with `> `",
    '{ "type": "heading", "level": 2, "text": "> Title" }',
    "every following block until the next heading with the same number of `#` or fewer, or the document's end",
    "heading with more `#` stays inside the section and can be a toggle heading itself",
    "starts collapsed for every reader when the page opens in the web",
    "open state stays in that view and is never saved or shared",
    "`get_doc` and `export_markdown` still return every block in the section",
    "`search` still searches its full content",
    "`> ` prefix is stored heading text", "`get_doc` and `search` retain it in returned heading text",
    "Markdown import and export keep it as `## > Title`", "other Markdown viewers show the `>` literally",
    "keep the prefix to keep the toggle", "Removing it makes an ordinary open heading",
    "adding it to an existing heading folds that heading's section",
    "section most readers can skip", "alternatives considered on an RFC page",
    "Do not use one for content a reader needs to understand or act on the page",
  ]) expect(toggles, rule).toContain(rule);
});

it("includes callouts in edit_doc essentials and teaches their syntax and restrained use", async () => {
  const rig = await local();
  const edit = await rig.ok("get_help", { topic: "edit_doc" });
  expect(edit.text).toContain("One block per paragraph, heading, list item, quote, callout, code fence or table.");

  const { text } = await rig.ok("get_help", { topic: "markdown" });
  expect(text).toContain("HTML comments are skipped on import, except a callout's icon comment described below.");
  const callouts = text.split("## Callouts\n")[1]?.split("## Cards\n")[0];
  expect(callouts).toBeDefined();
  for (const rule of [
    "`note`, `tip`, `important`, `warning` or `caution`",
    "first line is the marker alone", "> [!WARNING]\n    > Restarting the hub signs every browser out.",
    "Import reads the marker in any case; export writes it in uppercase",
    "one prose body with inline marks", "an empty `>` line separates paragraphs",
    "Lists, code and nested quotes stay literal text", "Any other `[!WORD]`, or text after the marker, keeps an ordinary quote",
    "one HTML comment on the line after the marker", "`> <!-- icon: 🚀 -->`",
    "one emoji character or a curated icon such as `:claude:`", '`type: "callout"`',
    "`variant` and optional `icon`", "`edit_block` takes either to change it", "an empty `icon` restores the default",
    "Override the icon only when it says something the variant's own icon does not",
    "note, missing context; tip, a better way; important, they will not succeed; warning, something breaks or work is lost; caution, an action cannot be undone",
    'one to three sentences that stand alone', 'do not begin with "Note:" or "Warning:"',
    "at most a couple per page, never two in a row, never for a whole section",
    "A recommendation to act on belongs in a card; a lasting choice belongs in a decision record",
  ]) expect(callouts, rule).toContain(rule);
});

it("documents dividers and their distinction from setext headings", async () => {
  const rig = await local();
  for (const topic of ["markdown", "edit_doc"]) {
    const { text } = await rig.ok("get_help", { topic });
    expect(text).toContain('Write `---` with a blank line above it for a divider');
    expect(text).toContain('`type: "divider"` with empty text over MCP');
    expect(text).toContain('Text directly above `---` becomes a level-2 heading.');
    if (topic === "markdown") expect(text).toContain('setext headings underlined with `===` (level 1) or `---` (level 2)');
  }
});

it("teaches column sizing and accepts the suggested widths through both writing tools", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "markdown" });
  expect(text).toContain("**Column widths.** Unsized columns share the width equally. After writing a table, give each short column (names, labels, states, dates, numbers) the width of its longest cell, header included: about 8 px per character plus 32 px, at least 120 px. Leave the prose column unsized so it takes the rest; when two columns hold prose, leave both unsized. Never narrow a prose column to fit more columns: if a row still reads badly at full width, use a list or split the table.");
  const widths = JSON.parse(text.match(/`(\{ "column_widths": \[120, null\] \})`/)![1]!);
  const table = "| Circle | Who is in it |\n| --- | --- |\n| Subscribers | Everyone who follows the page |";
  const page = await rig.ok("create_doc", { title: "Sized table example", description: "The help example sizes a short label column." });
  const inserted = await rig.ok("insert_block", { uuid: page.uuid, blocks: [{ type: "table", text: table, ...widths }] });
  const block = (await rig.ok("get_doc", { uuid: page.uuid })).blocks[0];
  expect(block.column_widths).toEqual([120, null]);
  const edited = await rig.ok("edit_block", { uuid: page.uuid, block_id: block.id, old_text: block.text,
    new_text: block.text, rev: block.rev, ...widths });
  expect(edited.block).toEqual(inserted.blocks[0]);
});

it("writes the markdown help's GitHub reference example as an ordinary external link", async () => {
  const rig = await local();
  const { text } = await rig.ok("get_help", { topic: "markdown" });
  const references = text.split("### GitHub references\n")[1]?.split("### Inline icons")[0];
  expect(references).toBeDefined();
  for (const rule of [
    "`github.com`", "`owner/repo#n`", "`repo#n`", "`#n`", "the URL itself",
    "same item as the address", "web shows it as a pill", "everywhere else it stays an ordinary link",
    "no special syntax or mark", "`/pull/<n>`", "`/issues/<n>`", "icon follows the address",
    "Link the reference, not a title", "linked title stays a plain link",
    "text renders as text", "`find_decisions` does not find it",
  ]) expect(references, rule).toContain(rule);
  const example = references!.match(/```json\n([\s\S]*?)\n```/)?.[1];
  expect(example).toBeDefined();
  const { inline } = JSON.parse(`{${example}}`);
  expect(inline).toEqual([
    { text: "Make caret placement deterministic (", marks: {} },
    { text: "app#2005", marks: { link: "https://github.com/acme/app/pull/2005" } },
    { text: ").", marks: {} },
  ]);
  const block = { type: "paragraph", text: "", inline };
  const created = await rig.ok("create_doc", {
    title: "GitHub reference example", description: "The inline example from markdown help.",
    blocks: [block],
  });
  const inserted = await rig.ok("insert_block", {
    uuid: created.uuid, after_block_id: created.blocks[0].id, blocks: [block],
  });
  const doc = rig.instance.replicas.replica(created.uuid).doc;
  for (const written of await readBlocks(rig, created.uuid, [created.blocks[0], inserted.blocks[0]])) {
    expect(written.text).toBe("Make caret placement deterministic (app#2005).");
    expect(getBlockInline(doc, written.id)).toEqual(inline);
  }
  const { markdown } = await rig.ok("export_markdown", { uuid: created.uuid, frontmatter: false });
  expect(markdown).toBe("Make caret placement deterministic ([app#2005](https://github.com/acme/app/pull/2005)).\n\n" +
    "Make caret placement deterministic ([app#2005](https://github.com/acme/app/pull/2005)).\n");
});
