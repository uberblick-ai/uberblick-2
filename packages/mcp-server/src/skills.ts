/** Skills bundled with this server and served through the MCP Skills extension (SEP-2640). */
import { fileURLToPath } from "node:url";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { log } from "./log.js";

/** Loaded once per process; every session's server shares the catalog. */
export const bundledSkills = await loadSkills(fileURLToPath(new URL("../skills", import.meta.url)), {
  prefix: "uberblick",
  strict: true,
  onWarning: ({ path, message }) => log.warn("bundled skill", { path, message }),
});
