import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { acquireWorkspaceRemovalRole, defaultWorkspaceDatabasePath, storeWorkspaceName } from "@uberblick/mcp-server";
import { validateWorkspaceName } from "@uberblick/schema";
import { ensureLocalSigningSecret, SigningSecretExposureError } from "@uberblick/mcp-server/project-config";
import { resolveMcpConfig } from "./budget.js";
import { type CommandArgs, usageError } from "./command.js";
import { acquireInitLock } from "@uberblick/mcp-server/init-lock";
import type { Io } from "./io.js";
import { PROJECT_CONFIG_FILE, type ProjectBinding, findProjectConfig, resolveProjectBinding, writeProjectBinding } from "@uberblick/mcp-server/project-binding";
import { seedStarterDocs } from "./starter.js";
import { fillMainRepositoryFromOrigin } from "./workspace-main-repository.js";
import { useBindingLines } from "./workspace-use-output.js";

export const WORKSPACE_CREATE_OPTIONS = {
  "no-starters": { type: "boolean", default: false },
} as const;

export const WORKSPACE_CREATE_HELP = `usage: ub workspace create <name> [--no-starters]

Create a separate local-only workspace with starter documents, and select it in
this directory's .uberblick.json. No hub or login is needed. Other workspaces,
project bindings and MCP registrations stay as they are.

options:
  --no-starters     seed only Writing pages, without a sidebar group
  -h, --help        show this help
`;

/** A shell override keeps selecting its binding after the project file changes. */
export function reportEnvironmentBinding(io: Io): void {
  if (process.env.UB_WORKSPACE_ID !== undefined || process.env.UB_HUB_URL !== undefined) {
    io.err("ub: environment binding still takes precedence; unset UB_WORKSPACE_ID and UB_HUB_URL to use the project binding.\n");
  }
}

export async function createWorkspaceCommand({ positionals, values }: CommandArgs<typeof WORKSPACE_CREATE_OPTIONS>, io: Io): Promise<number> {
  let name: string;
  try {
    name = validateWorkspaceName(positionals[0] ?? "");
  } catch (error) {
    usageError(error instanceof Error ? error.message : "invalid name");
  }
  const uuid = randomUUID();
  const binding: ProjectBinding = { workspaceId: uuid, hubUrl: null };
  // Always create in this directory, never overwrite an ancestor project's binding.
  const path = join(process.cwd(), PROJECT_CONFIG_FILE);
  let previous: ProjectBinding | null = null;
  let output = "";
  let creation: { close(): void } | undefined;
  try {
    const env = { ...process.env, WORKSPACE_ID: uuid, UB_WORKSPACE_ID: uuid, UB_HUB_URL: "local", HUB_URL: undefined,
      HUB_AUTH_TOKEN: undefined, HUB_ADMISSION: undefined,
      UBERBLICK_DB: defaultWorkspaceDatabasePath(uuid, process.env) };
    const { deviceLogin: _deviceLogin, ...base } = resolveMcpConfig(env);
    // Explicit offline config prevents an existing localhost login from dialing a hub.
    const config = { ...base, authSecret: null };
    const lock = await acquireInitLock(process.env, { command: "ub workspace create" });
    try {
      // Reject an invalid target before creating a replica. An ancestor binding
      // is not this new project's target and is left alone.
      if (findProjectConfig() === path) previous = resolveProjectBinding({ env: {} }).binding;
      try {
        ensureLocalSigningSecret(process.env);
      } catch (error) {
        // Offline workspace creation remains useful even when this computer's
        // secret must be replaced. Never repair or overwrite the exposed file.
        if (!(error instanceof SigningSecretExposureError)) throw error;
        io.err(`ub workspace create: ${error.message}.\n`);
      }
      if (existsSync(env.UBERBLICK_DB)) throw new Error("generated workspace already exists; retry creation");
      creation = acquireWorkspaceRemovalRole(config.databasePath, "creating");
      // Make the protected replica visible to uninstall's inventory before
      // releasing the configuration lock and allowing independent seeds.
      storeWorkspaceName(config, name);
    } finally { lock.release(); }
    await seedStarterDocs(env, config, values["no-starters"]);
    await fillMainRepositoryFromOrigin(uuid, null, config.databasePath);
    const publication = await acquireInitLock(process.env, { command: "ub workspace create" });
    try {
      // Another create in this directory may have completed while we seeded.
      previous = findProjectConfig() === path ? resolveProjectBinding({ env: {} }).binding : null;
      writeProjectBinding(binding, { path });
      output = `${useBindingLines(binding, previous, path, "created")}open the new workspace with: ub open\n`;
    } finally { publication.release(); }
    io.out(output);
    reportEnvironmentBinding(io);
    return 0;
  } catch (error) {
    io.err(`ub workspace create: ${error instanceof Error ? error.message : "creation failed"}. Project binding unchanged.\n`);
    return 1;
  } finally {
    creation?.close();
  }
}
