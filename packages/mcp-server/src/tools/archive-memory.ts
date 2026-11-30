import { archiveDocument, getDirectoryEntry } from "@uberblick/schema";
import { z } from "zod";
import { strictInput } from "../inputs.js";
import { commitMemoryCall } from "./memory.js";
import { DOCUMENT_WRITE, operation } from "./operation.js";
import { uuidArg } from "./schemas.js";

export const inputSchema = strictInput({
  operation_id: z.string().min(1).max(256).describe("Id for identical retries on this computer."),
  uuid: uuidArg.describe("Memory to archive."),
});

export const archiveMemoryOperation = operation(DOCUMENT_WRITE, inputSchema, (context, args) =>
  commitMemoryCall(context, "archive_memory", args, args.uuid, rooms => {
    const { replicas } = context;
    const directory = rooms.open(replicas.directory().room, "directory");
    rooms.memory(args.uuid, directory, false, true);
    const entry = getDirectoryEntry(directory, args.uuid);
    if (entry === null) throw new Error("Validated memory has no directory entry");
    const sidebar = rooms.open(replicas.sidebar().room, "sidebar");
    const records = archiveDocument(directory, sidebar, args.uuid);
    return {
      uuid: args.uuid, title: entry.title, records,
      archived: true, unpinned: true,
      ...rooms.durability(),
    };
  }));
