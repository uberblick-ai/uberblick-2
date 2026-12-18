/**
 * Register operations through the shared adapter for result validation and
 * failure serialization. Use schema helpers for document reads and writes so
 * content stays within the web editor's supported palette.
 * Prose writes target one block and data writes validated collections.
 * save_memory replaces only a memory's prose and metadata. There is no Markdown import.
 * Permanent deletion requires archive first.
 */

import type { McpServer, ServerContext } from "@modelcontextprotocol/server";
import type { Replicas } from "./replica.js";
import type { ServerWork } from "./server-work.js";
import { HelpCatalog } from "./help.js";
import { captureTool } from "./help-resources.js";
import { guarded } from "./tool-adapter.js";
import { tools } from "./tool-table.js";
import { createToolContext } from "./tools/context.js";

export function registerTools(
  server: McpServer,
  replicas: Replicas,
  work: ServerWork,
  waitForWriteAcknowledgement = false,
  assertWriteScope?: () => void,
): HelpCatalog {
  const help = new HelpCatalog();
  const context = createToolContext(replicas, work, help);
  for (const tool of tools) {
    const registered = server.registerTool(tool.name, {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.input,
      outputSchema: tool.output,
      annotations: tool.annotations,
    }, (() => {
      const call = guarded(tool, context, waitForWriteAcknowledgement, assertWriteScope);
      // v2 hands tools a ServerContext; the adapter keeps the v1-shaped request it was written for.
      return (args: Record<string, unknown>, ctx: ServerContext) =>
        call(args, { signal: ctx.mcpReq.signal, ...(ctx.mcpReq._meta === undefined ? {} : { _meta: ctx.mcpReq._meta }) });
    })());
    captureTool(help, tool, registered);
  }
  return help;
}
