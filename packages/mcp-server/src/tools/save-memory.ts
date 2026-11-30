import { appendBlock, deleteBlock, documentDirectoryFields, getBlocks, getDirectoryEntry, getMeta, initDoc, isDirectoryEntryArchived, isDirectoryEntryDeleted, setDescription, setKind, setMemoryAgent, setMemoryConfirmation, setMemoryOs, setMemoryRepository, setMemoryRuntime, setMemorySession, setMemorySource, setTitle, upsertDirectoryEntry } from "@uberblick/schema";
import { randomUUID } from "node:crypto";
import type * as Y from "yjs";
import { z } from "zod";
import { ToolError } from "../failures.js";
import { strictInput } from "../inputs.js";
import { commitMemoryCall, memoryScopeJson, memorySourceArg, memoryValue } from "./memory.js";
import { DOCUMENT_WRITE, operation } from "./operation.js";
import { descriptionArg, memoryAgentArg, memoryOsArg, memoryRepositoryArg, memoryRuntimeArg, memorySessionArg, normalizedMemoryScope, titleArg, uuidArg } from "./schemas.js";

export const inputSchema = strictInput({
  operation_id: z.string().min(1).max(256).describe("Id for identical retries on this computer."),
  uuid: uuidArg.optional().describe("Memory to replace or confirm; omit to create."),
  version: z.string().min(1).optional().describe("Required with uuid; read with get_doc."),
  confirm: z.literal(true).optional().describe("Confirm the read version; requires uuid/version and omits content and scope."),
  source: memorySourceArg.optional(),
  title: titleArg.optional().describe("Memory title; required unless confirming."),
  description: descriptionArg.describe("Memory discovery text.").nullable().optional().describe("Text or null; required unless confirming."),
  text: z.string().optional().describe("Complete literal plain text; required unless confirming."),
  agent: memoryAgentArg.describe("Agent name; omit for all agents.").optional(),
  repository: memoryRepositoryArg.describe("Owner/name repository; omit for the workspace.").optional(),
  runtime: memoryRuntimeArg.optional(),
  os: memoryOsArg.optional(),
  session: memorySessionArg.optional(),
}).superRefine((args, ctx) => {
  if ((args.uuid === undefined) !== (args.version === undefined)) ctx.addIssue({
    code: "custom", path: ["version"], message: "Supply uuid and version together to replace, or omit both to create.",
  });
  if (args.confirm) {
    if (args.uuid === undefined) ctx.addIssue({ code: "custom", path: ["uuid"], message: "Confirmation requires uuid and version." });
    for (const key of ["title", "description", "text", "agent", "repository", "runtime", "os", "session"] as const) {
      if (args[key] !== undefined) ctx.addIssue({ code: "custom", path: [key], message: "Confirmation does not take content or scope." });
    }
  } else {
    for (const key of ["title", "description", "text"] as const) {
      if (args[key] === undefined) ctx.addIssue({ code: "custom", path: [key], message: "Creating or replacing requires title, description and text." });
    }
  }
});

function writeMemory(doc: Y.Doc, uuid: string, args: z.infer<typeof inputSchema>) {
  const { title, description, text } = args;
  if (title === undefined || description === undefined || text === undefined) throw new Error("Validated memory write is missing content");
  const old = getMeta(doc, uuid);
  doc.transact(() => {
    if (args.uuid === undefined) {
      initDoc(doc, { uuid, title, ...(description === null ? {} : { description }) });
      setKind(doc, "memory");
    } else {
      if (old.title !== title) setTitle(doc, title);
      if (old.description !== description) setDescription(doc, description ?? "");
    }
    const scopeWriters = { agent: setMemoryAgent, repository: setMemoryRepository, runtime: setMemoryRuntime, os: setMemoryOs, session: setMemorySession };
    for (const field of ["agent", "repository", "runtime", "os", "session"] as const) {
      const value = args[field] === undefined ? "" : normalizedMemoryScope(field, args[field]);
      if ((old[field] ?? "") !== value) scopeWriters[field](doc, value);
    }
    if (memoryValue(doc, uuid).text !== text) {
      for (const block of getBlocks(doc)) deleteBlock(doc, block.id);
      if (text !== "") appendBlock(doc, { type: "paragraph", text });
    }
  });
}

export const saveMemoryOperation = operation(DOCUMENT_WRITE, inputSchema, (context, args) => {
  const uuid = args.uuid ?? randomUUID();
  return commitMemoryCall(context, "save_memory", args, uuid, rooms => {
    const { replicas } = context;
    const directory = rooms.open(replicas.directory().room, "directory");
    const doc = args.uuid === undefined
      ? rooms.open(`${replicas.config.workspaceId}/${uuid}`, "document")
      : rooms.memory(uuid, directory, true);
    const before = args.uuid === undefined ? undefined : memoryValue(doc, uuid);
    if (before !== undefined) {
      const currentMemory = before;
      // known limit: compares this replica's settled copy; revisit when hub-side memory compare-and-swap exists.
      if (currentMemory.version !== args.version) throw new ToolError("stale_memory", "The memory changed since it was read; merge into currentMemory and save with a new operation id", { currentMemory });
    }
    if (args.confirm) {
      if (before === undefined) throw new Error("Validated confirmation is missing its memory");
      setMemoryConfirmation(doc, { version: before.version, confirmedAt: Date.now(), ...(args.source === undefined ? {} : { source: args.source }) });
    } else {
      writeMemory(doc, uuid, args);
      const current = memoryValue(doc, uuid);
      if (before === undefined || before.version !== current.version) {
        setMemorySource(doc, args.source, args.source === undefined ? undefined : current.version);
        setMemoryConfirmation(doc, undefined);
      }
    }
    const meta = getMeta(doc, uuid);
    const previous = getDirectoryEntry(directory, uuid);
    const now = Date.now();
    const changed = before === undefined || before.version !== memoryValue(doc, uuid).version;
    const updatedAt = changed ? now : previous?.updatedAt;
    upsertDirectoryEntry(directory, {
      ...previous, uuid, title: meta.title, description: meta.description ?? "", kind: "memory",
      ...documentDirectoryFields(doc), createdAt: previous?.createdAt ?? now,
      ...(updatedAt === undefined ? {} : { updatedAt }),
    });
    const similar_memories = replicas.store.similarMemories(`${meta.title} ${meta.description ?? ""}`, uuid).flatMap(hit => {
      const entry = getDirectoryEntry(directory, hit.uuid);
      if (entry?.kind !== "memory" || isDirectoryEntryArchived(directory, hit.uuid) || isDirectoryEntryDeleted(directory, hit.uuid)) return [];
      return [{ uuid: entry.uuid, title: entry.title, description: entry.description ?? null,
        ...memoryScopeJson(entry),
      }];
    });
    return { memory: memoryValue(doc, uuid), similar_memories, ...rooms.durability() };
  });
});
