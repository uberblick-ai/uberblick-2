import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/client/stdio";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import { afterAll, describe, expect, it } from "vitest";
import { mainProcess } from "./process-helpers.js";
import { PACKAGE_ROOT, WORKSPACE, removeTempDirs, tempDatabasePath } from "./helpers.js";

afterAll(() => {
  removeTempDirs();
});

async function connect(mode: "legacy" | { pin: "2026-07-28" }) {
  const transport = new StdioClientTransport({
    ...mainProcess(),
    cwd: PACKAGE_ROOT,
    env: { ...getDefaultEnvironment(), WORKSPACE_ID: WORKSPACE, UBERBLICK_DB: tempDatabasePath() },
    stderr: "ignore",
  });
  const client = new Client({ name: "skills-probe", version: "0.0.0" }, { versionNegotiation: { mode } });
  await client.connect(transport);
  return client;
}

describe("bundled skills over the MCP Skills extension", () => {
  it("lists, gets and serves verified files on the 2026-07-28 revision", async () => {
    const client = await connect({ pin: "2026-07-28" });
    try {
      expect(client.getProtocolEra()).toBe("modern");
      const skills = new SkillsClient(client);
      expect(skills.supported).toBe(true);
      const listing = await skills.list();
      expect(listing.skills.map(skill => skill.uri)).toEqual(["skill://uberblick/uberblick-memories/SKILL.md"]);
      const [entry] = listing.skills;
      expect(entry!.frontmatter.name).toBe("uberblick-memories");
      const { skill } = await skills.get(entry!.uri);
      const main = await skills.read(skill);
      expect(main.verified).toBe(true);
      expect(main.body).toContain("get_memories");
      const reference = await skills.read(skill, "references/scopes.md");
      expect(reference.verified).toBe(true);
      // Tools still work on the modern era.
      const tools = await client.listTools();
      expect(tools.tools.some(tool => tool.name === "get_memories")).toBe(true);
    } finally {
      await client.close();
    }
  }, 30_000);

  it("keeps serving 2025 clients through initialize", async () => {
    const client = await connect("legacy");
    try {
      expect(client.getProtocolEra()).toBe("legacy");
      const resources = await client.listResources();
      expect(resources.resources.some(resource => resource.uri.startsWith("uberblick://help/"))).toBe(true);
      const tools = await client.listTools();
      expect(tools.tools.length).toBeGreaterThan(30);
    } finally {
      await client.close();
    }
  }, 30_000);
});
