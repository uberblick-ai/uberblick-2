import { listDirectory, memoryReviewState } from "@uberblick/schema";
import { strictInput } from "../inputs.js";
import { isoTimestamp } from "../timestamps.js";
import { READ, operation } from "./operation.js";
import { memoryAgentArg, memoryOsArg, memoryRepositoryArg, memoryRuntimeArg, memoryScopeFilter, memorySessionArg } from "./schemas.js";
import { memoryScopeJson, memoryTraceJson } from "./memory.js";

export const inputSchema = strictInput({
  agent: memoryAgentArg.optional().describe("The lowercase agent name to include, together with memories naming no agent. Omit to leave agents unfiltered."),
  repository: memoryRepositoryArg.optional().describe("The owner/name repository to include, together with memories naming no repository. Case is ignored. Omit to leave repositories unfiltered."),
  runtime: memoryRuntimeArg.optional().describe("Runtime filter plus unscoped memories; future lowercase tokens accepted. Omit for all runtimes."),
  os: memoryOsArg.optional().describe("Operating-system filter plus unscoped memories; future lowercase tokens accepted. Omit for all systems."),
  session: memorySessionArg.optional().describe("Session filter plus unscoped memories; future lowercase tokens accepted. Omit for all sessions."),
});

export const getMemoriesOperation = operation(READ, inputSchema, (context, args, _request) => {
  const filters = ["agent", "repository", "runtime", "os", "session"].map(field => {
    const key = field as keyof typeof args;
    return [key, memoryScopeFilter(key, args[key])] as const;
  });

  const { replicas } = context;
  const directory = replicas.directory();
  const complete = replicas.roomComplete(directory.room);
  return {
    workspace: replicas.config.workspaceId,
    complete,
    ...(complete ? {} : {
      directoryHint: "The hub has not delivered the document directory to this replica yet, so memories may be missing; " +
        "sync_status says whether it can still arrive.",
    }),
    memories: listDirectory(directory.doc)
      .filter(entry => entry.kind === "memory" && filters.every(([field, value]) =>
        value === undefined || entry[field] === undefined || entry[field] === value))
      .map(entry => {
        const updatedAt = isoTimestamp(entry.updatedAt);
        return {
          uuid: entry.uuid,
          title: entry.title,
          description: entry.description ?? null,
          ...memoryScopeJson(entry),
          // known limit: released-client changes reach this cache after a current replica opens the memory; revisit when the directory can validate rooms independently.
          reviewState: memoryReviewState(entry),
          // known limit: directory traces may predate edits through other paths; revisit when the index can validate memory versions.
          ...memoryTraceJson(entry),
          ...(updatedAt === undefined ? {} : { updatedAt }),
        };
      }),
    hub: replicas.hubState(),
  };
});
