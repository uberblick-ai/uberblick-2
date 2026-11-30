import {
  BLOCK_TYPES,
  DECISION_STATUSES,
  EXTERNAL_HREF,
  LIST_STYLES,
  MAX_DESCRIPTION_LENGTH,
  MAX_LIST_INDENT,
  MAX_TLDR_LENGTH,
  canonicalDocumentUuid,
} from "@uberblick/schema";
import { MEMORY_OS, MEMORY_RUNTIMES, MEMORY_SESSIONS, normalizeMemoryAgent, normalizeMemoryOs, normalizeMemoryRepository, normalizeMemoryRuntime, normalizeMemoryScopeValue, normalizeMemorySession } from "../../../schema/src/memory.js";
import { z } from "zod";
import { ToolError } from "../failures.js";

// Refuse identities that cannot resolve as document UUIDs.
// Format metadata omits the advertised regex while retaining runtime validation.
export const uuidArg = z.uuid().meta({ pattern: undefined }).transform((value, ctx) => {
  const uuid = canonicalDocumentUuid(value);
  if (uuid === null) {
    ctx.addIssue({ code: "custom", message: "not a document UUID" });
    return z.NEVER;
  }
  return uuid;
}).describe("Document UUID.");

export const revisionArg = z.string().min(1).max(256)
  .describe("Hub revision ID from this document's cached list_revisions catalog; distinct from get_doc's page and block rev hashes. Historical reads use downloaded snapshots, fetching missing snapshots when connected.");

/**
 * Trim before measuring and storing; whitespace must not satisfy the minimum
 * or silence the missing-description nudge.
 */
export const descriptionArg = z
  .string({
    error:
      "create_doc requires `description`, and set_metadata accepts it. For regular pages, use agent-only discovery text; " +
      "a keyword list is fine. For decisions, write a short line on why this answer was chosen or what changed; people see it in the topic's history.",
  })
  .trim()
  .min(1, "a description cannot be empty or whitespace")
  .max(
    MAX_DESCRIPTION_LENGTH,
    `a description is at most ${MAX_DESCRIPTION_LENGTH} characters`,
  )
  .describe("Regular pages: agent-only discovery text; a keyword list is fine. Decisions: short line on why this answer was chosen or what changed, shown in the topic's history.");

export const tldrArg = z
  .string({
    error:
      "A `tldr` is one or two sentences of plain English for a person, or null to clear it.",
  })
  .trim()
  .min(1, "a TL;DR cannot be empty or whitespace; pass null to clear it")
  .max(
    MAX_TLDR_LENGTH,
    `a TL;DR is at most ${MAX_TLDR_LENGTH} characters — one or two sentences`,
  )
  .nullable()
  .describe(
    `One or two sentences of plain English for a person opening a regular document. At most ${MAX_TLDR_LENGTH} characters; null clears it. Decisions have no TL;DR.`,
  );

export const decisionAnswerArg = z.object({
  who: z.string().trim().min(1).describe("Person who gave the answer."),
  when: z.string().trim().check(z.iso.datetime({
    offset: true,
    error: "Use an ISO 8601 date-time with a time zone, e.g. 2026-10-24T10:55:00Z; pass the current time if the answer was given just now.",
  })).meta({ pattern: undefined }).describe("When the person gave the answer: an ISO 8601 date-time with a time zone, e.g. 2026-10-24T10:55:00Z. Pass the current time if the answer was given just now."),
  where: z.string().trim().min(1).describe("Where the answer was given, such as a conversation or review URL."),
}).strict().describe("Record a person's answer, not the agent's own approval. MCP does not verify its provenance.");

export type DecisionAnswer = z.infer<typeof decisionAnswerArg>;

/**
 * create_doc and set_metadata share one title rule: trim before measuring,
 * refuse emptiness and impose no length bound.
 */
export const titleArg = z
  .string()
  .trim()
  .min(1, "a title cannot be empty or whitespace")
  .describe("Display title. Identity is the document's UUID, never this.");

export const documentKindArg = z.enum(["decision", "memory"]).describe(
  "The document's kind. Memory holds what an agent learns and has no lifecycle status. Omit kind for an ordinary working document.",
);

// Keep malformed scope values for a named refusal with recovery before writing.
export const memoryAgentArg = z.unknown().meta({ type: "string" })
  .describe("Memory only: one lowercase agent name, without leading or trailing whitespace. Omit for every agent; a blank string clears it.");
export const memoryRepositoryArg = z.unknown().meta({ type: "string" })
  .describe("Memory only: one repository as owner/name; identity ignores letter case and is stored lowercase. Omit for the whole workspace; a blank string clears it.");
export const memoryRuntimeArg = z.unknown().meta({ type: "string" })
  .describe("Memory runtime: claude or codex; omitted applies to all, blank clears.");
export const memoryOsArg = z.unknown().meta({ type: "string" })
  .describe("Memory os: linux, macos or windows; omitted applies to all, blank clears.");
export const memorySessionArg = z.unknown().meta({ type: "string" })
  .describe("Memory session: headless or interactive; omitted applies to all, blank clears.");

const memoryScopeValues = { runtime: MEMORY_RUNTIMES, os: MEMORY_OS, session: MEMORY_SESSIONS };
type MemoryScopeField = "agent" | "repository" | keyof typeof memoryScopeValues;

export function normalizedMemoryScope(field: MemoryScopeField, value: unknown): string {
  const normalizers = { agent: normalizeMemoryAgent, repository: normalizeMemoryRepository,
    runtime: normalizeMemoryRuntime, os: normalizeMemoryOs, session: normalizeMemorySession };
  const normalized = normalizers[field](value);
  if (normalized !== null) return normalized;
  if (field === "runtime" || field === "os" || field === "session") {
    const allowed = memoryScopeValues[field];
    throw new ToolError(`invalid_memory_${field}`, `A memory ${field} must be one of: ${allowed.join(", ")}.`, { field, allowed });
  }
  const rule = field === "agent" ? "a lowercase agent name without leading or trailing whitespace" : "a repository in owner/name form";
  throw new ToolError(`invalid_memory_${field}`, `A memory ${field} needs ${rule}.`, {
    field,
  });
}

export function memoryScopeFilter(field: MemoryScopeField, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const normalized = field === "agent" || field === "repository" ? normalizedMemoryScope(field, value) : normalizeMemoryScopeValue(value);
  if (normalized !== null && normalized !== "") return normalized;
  throw new ToolError(`invalid_memory_${field}`, `A memory ${field} filter must be a nonempty lowercase value without surrounding whitespace; omit it to leave the field unfiltered.`, { field });
}

export const documentStatusArg = z
  .enum(DECISION_STATUSES)
  .describe("The recorded lifecycle state. Its kind owns the legal values.");

const INLINE_RUNS =
  "Prose (paragraph, heading, list-item, quote, callout, footnote) runs `[{text, marks}]`: marks are bold, italic, strike, " +
  "inlineCode, link (external http(s) URL), docLink (document UUID) or footnoteRef (true on exactly one [^label]). Replaces `text` with joined run texts. " +
  "Unescaped [^label] becomes a reference in regular-document prose, outside links and inline code; not inside footnotes or decision answers. " +
  "Bare http(s) and www. addresses become external links outside existing link, docLink and inlineCode runs. " +
  "Code, terminal and chart ignore it and use literal `text`; tables, cards and figma ignore it and parse inline " +
  "Markdown from `text` (one GFM table or content inside :::card/:::figma). Empty docLink text takes the target's " +
  "current title. A target unknown to this replica's directory refuses with doclink_target_not_known_locally " +
  "before writing; archived targets are accepted.";

/**
 * Canonicalize through the model before lookups and writes: case-sensitive
 * room keys must not split one UUID into multiple rooms.
 */
export const docLinkTargetArg = z
  .uuid("a document reference is a target document UUID, never a path or a title")
  .meta({ pattern: undefined })
  .transform((value, ctx) => {
    const docId = canonicalDocumentUuid(value);
    if (docId === null) {
      ctx.addIssue({ code: "custom", message: "not a document UUID" });
      return z.NEVER;
    }
    return docId;
  });

export const inlineArg = z
  .array(
    z
      .object({
        text: z.string(),
        marks: z
          .object({
            bold: z.boolean().optional(),
            italic: z.boolean().optional(),
            strike: z.boolean().optional(),
            inlineCode: z.boolean().optional(),
            footnoteRef: z.boolean().optional(),
            link: z
              .string()
              .regex(EXTERNAL_HREF, "a link is an external http(s) URL")
              .optional(),
            docLink: docLinkTargetArg.optional(),
          })
          .strict()
          // Both link marks are invalid input; rereading cannot repair the call.
          .refine(
            (marks) => marks.link === undefined || marks.docLink === undefined,
            "a run is an external link or a document reference, never both",
          ),
      })
      .strict(),
  )
  .optional()
  .describe(INLINE_RUNS);

export const listStyleArg = z.enum(LIST_STYLES);
export const listIndentArg = z.number().int().min(0).max(MAX_LIST_INDENT);

// Preserve malformed values for the shared validator and its named refusal.
export const columnWidthsArg = z.unknown().meta({
  type: "array",
  items: { anyOf: [{ type: "integer", exclusiveMinimum: 0 }, { type: "null" }] },
}).optional().describe("Tables only: one positive whole CSS-pixel width or null per table column. Null clears; omission keeps widths. Sizing guidance: markdown help.");

// Keep malformed labels for the model's named refusal before any write.
export const footnoteLabelArg = z.unknown().meta({ type: "string" }).optional()
  .describe("Footnotes only: required nonempty label without whitespace, [, ] or backslash. Labels match ignoring case; duplicates and unused labels are kept. On edit_block, omission keeps the label.");

export const blockShape = {
  type: z.enum([...BLOCK_TYPES]),
  text: z.string().optional().describe(
    "Prose with automatic links for bare web addresses and footnote references written as [^label] (`inline` supplies other formatting), literal code/terminal/chart source, exactly one GFM table, " +
      "or :::card/:::figma content without delimiters. See markdown help for cell formatting, container keys, " +
      "buttons and links. Invalid content refuses with invalid_table, invalid_card or invalid_figma before writing.",
  ),
  level: z
    .number()
    .int()
    .min(1)
    .max(6)
    .optional()
    .describe("Heading level. Headings only."),
  language: z
    .string()
    .optional()
    .describe("Code language, e.g. \"ts\". Code blocks only. Drawings are code blocks too, with language \"ablauf\" or \"wireframe\"."),
  list: listStyleArg.optional().describe("List style: bullet, ordered, unchecked (- [ ]) or checked (- [x]). List items only; omitted means bullet."),
  indent: listIndentArg.optional().describe("List depth, an integer from 0 to 3. List items only; omitted means 0."),
  variant: z.string().optional().describe("Callout variant: note, tip, important, warning or caution; omitted means note. Ignored for other block types."),
  icon: z.string().optional().describe("Callout icon override: one emoji character or a curated :name: icon. Ignored for other block types."),
  label: footnoteLabelArg,
  inline: inlineArg,
};

// Seed blocks deliberately omit column widths; size them with edit_block later.
export const blockInputSchema = z.object(blockShape).strict();
export const insertedBlockInputSchema = z.object({ ...blockShape, column_widths: columnWidthsArg }).strict();
