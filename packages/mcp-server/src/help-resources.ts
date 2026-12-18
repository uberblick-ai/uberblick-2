/** SDK adapter for bundled resources and help captured from tool registrations. */
import { ResourceTemplate } from "@modelcontextprotocol/server";
import type { McpServer, RegisteredTool } from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { HelpCatalog, ToolHelp } from "./help.js";
import type { ServerWork } from "./server-work.js";
import { ClientSafeResourceError, guardedResource } from "./resource-adapter.js";

/** Render the schemas as tools/list advertises them, and refuse an example they reject. */
export function captureTool(help: HelpCatalog, entry: ToolHelp, tool: RegisteredTool): void {
  const input = tool.inputSchema as z.ZodObject | undefined;
  const output = tool.outputSchema as z.ZodObject | undefined;
  if (input === undefined || output === undefined || tool.title === undefined || tool.description === undefined) {
    throw new Error(`Help requires the full registered contract for ${entry.name}`);
  }
  input.parse(entry.example);
  help.addTool(entry, { title: tool.title, description: tool.description });
}

export function registerHelpResources(server: McpServer, help: HelpCatalog, work: ServerWork): void {
  server.registerResource(
    "help",
    new ResourceTemplate("uberblick://help/{topic}", {
      list: guardedResource(() => {
        work.assertOpen();
        return { resources: help.list().map(({ id, ...entry }) => ({ ...entry, name: id, mimeType: "text/markdown" })) };
      }),
    }),
    { title: "Product help", description: "Bundled, version-matched, workspace-agnostic product help.", mimeType: "text/markdown" },
    guardedResource((uri: URL, { topic }: { topic?: string | string[] }) => {
      work.assertOpen();
      const found = typeof topic === "string" ? help.get(topic) : undefined;
      if (found === undefined) {
        // MCP 2025-11-25 specifies resource-not-found; SDK 1.32.1 has no named constant.
        throw new ClientSafeResourceError(-32002, `Resource not found: ${uri.href}`, { uri: uri.href });
      }
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: found.text }] };
    }),
  );
}
