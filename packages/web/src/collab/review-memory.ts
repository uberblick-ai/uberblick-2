import {
  getDirectoryEntry,
  getMeta,
  isDirectoryEntryArchived,
  isDirectoryEntryDeleted,
  parseRoom,
  serializeMemoryContent,
  setMemoryReview,
} from "@uberblick/schema";
import type { MemoryContent } from "@uberblick/schema";
import type { RoomConnection } from "./rooms.js";

export interface MemoryReviewSource {
  connection: RoomConnection;
  directory: RoomConnection | null;
}

/** Hash the same captured bytes as get_doc, without allowing edits during the await to enter the review. */
export async function memoryContentVersion(content: MemoryContent): Promise<string> {
  const bytes = new TextEncoder().encode(serializeMemoryContent(content));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function memoryReviewFailure({ connection, directory }: MemoryReviewSource, displayName: string): string | null {
  if (!connection.status.writable || !connection.status.synced) return "Wait for this memory to synchronize and become writable.";
  if (directory === null || !directory.status.writable || !directory.status.synced) return "Wait for the workspace directory to synchronize and become writable.";
  const room = parseRoom(connection.room);
  const directoryRoom = parseRoom(directory.room);
  const meta = getMeta(connection.ydoc);
  const entry = getDirectoryEntry(directory.ydoc, room.uuid);
  if (!directoryRoom.isDirectory || directoryRoom.workspaceId !== room.workspaceId || meta.uuid !== room.uuid ||
    meta.kind !== "memory" || entry?.kind !== "memory" || isDirectoryEntryDeleted(directory.ydoc, room.uuid)) {
    return "This memory is no longer available. Reopen it before marking it reviewed.";
  }
  if (isDirectoryEntryArchived(directory.ydoc, room.uuid)) return "Restore this memory before marking it reviewed.";
  if (displayName.trim() === "") return "Set a display name before marking a memory reviewed.";
  return null;
}

export async function reviewMemory(source: MemoryReviewSource, displayName: string, content: MemoryContent): Promise<{ ok: true } | { ok: false; message: string }> {
  const failure = memoryReviewFailure(source, displayName);
  if (failure !== null) return { ok: false, message: failure };
  const version = await memoryContentVersion(content);
  const currentFailure = memoryReviewFailure(source, displayName);
  if (currentFailure !== null) return { ok: false, message: currentFailure };
  // Record one atomic value so concurrent reviews cannot mix a person's name with another snapshot.
  // known limit: the hub does not verify review attribution; revisit when the hub records reviewers.
  setMemoryReview(source.connection.ydoc, { reviewedBy: displayName.trim(), reviewedAt: Date.now(), reviewedWhere: "web", version, content });
  return { ok: true };
}
