import { getBlocksWithInline, getDirectoryEntry, getMeta, isDirectoryEntryArchived, isDirectoryEntryDeleted, normalizeMemorySource, roomForDoc } from "@uberblick/schema";
import type { MemoryConfirmation, MemorySource } from "@uberblick/schema";
import { createHash } from "node:crypto";
import * as Y from "yjs";
import { z } from "zod";
import { ToolError } from "../failures.js";
import { isoTimestamp } from "../timestamps.js";
import { PersistenceError } from "../replica.js";
import { WorkspaceDetachedError, WorkspaceRemovedError } from "../store.js";
import type { ToolContext } from "./context.js";

export const memorySourceArg = z.object({
  reference: z.string().optional().describe("owner/name#number."),
  run: z.string().optional().describe("1–128 letters, digits, hyphens or underscores."),
}).strict().transform((value, ctx) => {
  const source = normalizeMemorySource(value);
  if (source !== null) return source;
  ctx.addIssue({ code: "custom", message: "Source needs a valid owner/name#positive-number reference, a run token, or both." });
  return z.NEVER;
}).describe("Writing item, run, or both; see help.");

export function memoryTraceJson(fields: {
  memorySource?: MemorySource | undefined;
  memorySourceVersion?: string | undefined;
  memoryConfirmation?: MemoryConfirmation | undefined;
}, version?: string) {
  const confirmation = fields.memoryConfirmation;
  const confirmedAt = isoTimestamp(confirmation?.confirmedAt);
  return {
    ...(fields.memorySource !== undefined && (version === undefined || fields.memorySourceVersion === version)
      ? { source: fields.memorySource } : {}),
    ...(confirmation !== undefined && confirmedAt !== undefined && (version === undefined || confirmation.version === version)
      ? { confirmation: { confirmedAt, ...(confirmation.source === undefined ? {} : { source: confirmation.source }) } } : {}),
  };
}

export function memoryScopeJson(scope: { agent?: string; repository?: string; runtime?: string; os?: string; session?: string }) {
  return {
    ...(scope.agent === undefined ? {} : { agent: scope.agent }),
    ...(scope.repository === undefined ? {} : { repository: scope.repository }),
    ...(scope.runtime === undefined ? {} : { runtime: scope.runtime }),
    ...(scope.os === undefined ? {} : { os: scope.os }),
    ...(scope.session === undefined ? {} : { session: scope.session }),
  };
}

/** Whole-memory replacement uses literal text; existing blocks remain readable. */
export function memoryValue(doc: Y.Doc, uuid: string) {
  const meta = getMeta(doc, uuid);
  const blocks = getBlocksWithInline(doc);
  const fields = {
    uuid, title: meta.title, description: meta.description,
    text: blocks.map(({ block }) => block.text).join("\n\n"),
    ...memoryScopeJson(meta),
  };
  const version = createHash("sha256").update(JSON.stringify({ ...fields, blocks })).digest("hex");
  return { ...fields, version };
}

/** Detached rooms keep failed commits out of live Yjs documents and providers. */
export class MemoryRooms {
  private readonly docs = new Map<string, { doc: Y.Doc; before: Uint8Array; purpose: string; changed: boolean }>();

  constructor(private readonly context: ToolContext) {}

  open(room: string, purpose: string): Y.Doc {
    const existing = this.docs.get(room);
    if (existing !== undefined) return existing.doc;
    const doc = new Y.Doc();
    const state = this.context.replicas.store.memoryOperationRoom(room);
    if (state !== null) Y.applyUpdate(doc, state);
    const staged = { doc, before: Y.encodeStateVector(doc), purpose, changed: false };
    doc.on("update", () => { staged.changed = true; });
    this.docs.set(room, staged);
    return doc;
  }

  memory(uuid: string, directory: Y.Doc, writable: boolean, allowUnhydrated = false): Y.Doc {
    const { replicas } = this.context;
    if (replicas.isDeleted(uuid) || isDirectoryEntryDeleted(directory, uuid)) {
      throw new ToolError("doc_deleted", `Document ${uuid} was permanently deleted`, { uuid });
    }
    const stub = getDirectoryEntry(directory, uuid);
    if (stub === null) throw new ToolError("doc_not_found", `No document ${uuid} in this workspace`, { uuid });
    if (stub.kind !== "memory") throw memoryRequired(uuid);
    if (writable && isDirectoryEntryArchived(directory, uuid)) {
      throw new ToolError("doc_archived", `Memory ${uuid} is archived; restore_doc before editing`, { uuid });
    }
    const doc = this.open(roomForDoc(replicas.config.workspaceId, uuid), "document");
    const meta = getMeta(doc, uuid);
    if (meta.uuid === "" && allowUnhydrated) return doc;
    if (meta.uuid === "") throw new ToolError("doc_not_hydrated", `Memory ${uuid} has not synced to this replica`, { uuid });
    if (meta.kind !== "memory") throw memoryRequired(uuid);
    return doc;
  }

  updates() {
    const metadata = this.context.replicas.createUpdateOrigin();
    return [...this.docs].flatMap(([room, { doc, before, purpose, changed }]) => {
      if (!changed) return [];
      const payload = Y.encodeStateAsUpdate(doc, before);
      return payload.length <= 2 ? [] : [{ room, payload, metadata, purpose }];
    });
  }

  durability() {
    const rooms = this.updates().map(({ room, purpose }) => ({
      room, purpose, applied: true as const, synced: false,
    }));
    return { applied: true as const, synced: false, rooms, hub: this.context.replicas.hubState() };
  }

  close() { for (const { doc } of this.docs.values()) doc.destroy(); }
}

function memoryRequired(uuid: string) {
  return new ToolError("memory_required", `Document ${uuid} is not a memory`, { uuid });
}

/** Finalize after transport acknowledgement so retries repeat the first public answer. */
export class MemoryResult {
  constructor(readonly payload: Record<string, unknown>, private readonly context: ToolContext, private readonly operationId: string) {}

  finish(payload: object): Record<string, unknown> {
    let result: ReturnType<ToolContext["replicas"]["finalizeMemoryOperation"]>;
    try {
      result = this.context.replicas.finalizeMemoryOperation(this.operationId, payload);
    } catch (error) {
      if (!(error instanceof PersistenceError)) throw error;
      if (error.cause instanceof WorkspaceDetachedError || error.cause instanceof WorkspaceRemovedError) throw error;
      throw new ToolError("persistence_failed", "The memory write was applied, but its replay result could not be finalized", {
        applied: true, partial: false, synced: "synced" in payload && payload.synced === true,
        room: error.room, operation_id: this.operationId,
        recovery: "Restart the MCP server, then retry the same operation_id and identical input to finish recording its result. Do not create a new operation.",
      });
    }
    if (result.status === "deleted") throw new ToolError("doc_deleted", "This memory was permanently deleted", { uuid: result.uuid });
    return result.result;
  }
}

export function commitMemoryCall(
  context: ToolContext,
  tool: string,
  args: { operation_id: string },
  uuid: string,
  build: (rooms: MemoryRooms) => Record<string, unknown>,
) {
  // Explicit input schemas fix property order before hashing, independent of JSON key order.
  const hash = createHash("sha256").update(JSON.stringify([tool, args])).digest("hex");
  const rooms = new MemoryRooms(context);
  try {
    const committed = context.replicas.commitMemoryOperation(args.operation_id, hash, uuid, () => {
      const result = build(rooms);
      return { result, updates: rooms.updates() };
    });
    if (committed.status === "deleted") {
      throw new ToolError("doc_deleted", `Memory ${committed.uuid} was permanently deleted`, { uuid: committed.uuid });
    }
    if (committed.status === "conflict") {
      throw new ToolError("operation_id_conflict", "This operation id was already used with different input", { operation_id: args.operation_id });
    }
    context.replicas.refresh();
    const record = context.replicas.store.memoryOperation(args.operation_id);
    if (record?.deleted || context.replicas.isDeleted(record?.uuid ?? uuid)) {
      throw new ToolError("doc_deleted", "This memory was permanently deleted", { uuid: record?.uuid ?? uuid });
    }
    const result = record?.result;
    if (result === null || result === undefined) throw new Error("Missing committed memory result");
    return new MemoryResult(result, context, args.operation_id);
  } finally {
    rooms.close();
  }
}
