import { appendBlock, deleteBlock, documentDirectoryFields, getBlocks, getDirectoryEntry, getMeta, initDoc, isDirectoryEntryArchived, isDirectoryEntryDeleted, setDescription, setKind, setMemoryAgent, setMemoryOs, setMemoryRepository, setMemoryRuntime, setMemorySession, setTitle, upsertDirectoryEntry } from "@uberblick/schema";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ToolError } from "../failures.js";
import { strictInput } from "../inputs.js";
import { commitMemoryCall, memoryScopeJson, memoryValue } from "./memory.js";
import { DOCUMENT_WRITE, operation } from "./operation.js";
import { descriptionArg, memoryAgentArg, memoryOsArg, memoryRepositoryArg, memoryRuntimeArg, memorySessionArg, normalizedMemoryScope, titleArg, uuidArg } from "./schemas.js";

export const inputSchema = strictInput({
  operation_id: z.string().min(1).max(256).describe("Id for identical retries on this computer."),
  uuid: uuidArg.optional().describe("Memory to replace; omit to create."),
  version: z.string().min(1).optional().describe("Required with uuid; read with get_doc."),
  title: titleArg.describe("Memory title."),
  description: descriptionArg.describe("Memory discovery text.").nullable().describe("Null clears description."),
  text: z.string().describe("Complete literal plain text; replaces the body."),
  agent: memoryAgentArg.describe("Agent name; omit for all agents.").optional(),
  repository: memoryRepositoryArg.describe("Owner/name repository; omit for the workspace.").optional(),
  runtime: memoryRuntimeArg.optional(),
  os: memoryOsArg.optional(),
  session: memorySessionArg.optional(),
}).superRefine((args, ctx) => {
  if ((args.uuid === undefined) !== (args.version === undefined)) ctx.addIssue({
    code: "custom", path: ["version"], message: "Supply uuid and version together to replace, or omit both to create.",
  });
});

export const saveMemoryOperation = operation(DOCUMENT_WRITE, inputSchema, (context, args) => {
  const uuid = args.uuid ?? randomUUID();
  return commitMemoryCall(context, "save_memory", args, uuid, rooms => {
    const agent = args.agent === undefined ? "" : normalizedMemoryScope("agent", args.agent);
    const repository = args.repository === undefined ? "" : normalizedMemoryScope("repository", args.repository);
    const runtime = args.runtime === undefined ? "" : normalizedMemoryScope("runtime", args.runtime);
    const os = args.os === undefined ? "" : normalizedMemoryScope("os", args.os);
    const session = args.session === undefined ? "" : normalizedMemoryScope("session", args.session);
    const { replicas } = context;
    const directory = rooms.open(replicas.directory().room, "directory");
    const doc = args.uuid === undefined
      ? rooms.open(`${replicas.config.workspaceId}/${uuid}`, "document")
      : rooms.memory(uuid, directory, true);
    if (args.uuid !== undefined) {
      const currentMemory = memoryValue(doc, uuid);
      // known limit: compares this replica's settled copy; revisit when hub-side memory compare-and-swap exists.
      if (currentMemory.version !== args.version) throw new ToolError("stale_memory", "The memory changed since it was read; merge into currentMemory and save with a new operation id", { currentMemory });
    }
    const old = getMeta(doc, uuid);
    doc.transact(() => {
      if (args.uuid === undefined) {
        initDoc(doc, { uuid, title: args.title, ...(args.description === null ? {} : { description: args.description }) });
        setKind(doc, "memory");
      } else {
        if (old.title !== args.title) setTitle(doc, args.title);
        if (old.description !== args.description) setDescription(doc, args.description ?? "");
      }
      if ((old.agent ?? "") !== agent) setMemoryAgent(doc, agent);
      if ((old.repository ?? "") !== repository) setMemoryRepository(doc, repository);
      if ((old.runtime ?? "") !== runtime) setMemoryRuntime(doc, runtime);
      if ((old.os ?? "") !== os) setMemoryOs(doc, os);
      if ((old.session ?? "") !== session) setMemorySession(doc, session);
      if (memoryValue(doc, uuid).text !== args.text) {
        for (const block of getBlocks(doc)) deleteBlock(doc, block.id);
        if (args.text !== "") appendBlock(doc, { type: "paragraph", text: args.text });
      }
    });
    const meta = getMeta(doc, uuid);
    const previous = getDirectoryEntry(directory, uuid);
    const now = Date.now();
    upsertDirectoryEntry(directory, {
      ...previous, uuid, title: meta.title, description: meta.description ?? "", kind: "memory",
      ...documentDirectoryFields(doc), createdAt: previous?.createdAt ?? now, updatedAt: now,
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
