import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { tools } from "../src/tool-table.js";

const config = readFileSync(new URL("../../../ub-agents.yaml", import.meta.url), "utf8");

function role(name: string): string {
  const body = config.match(new RegExp(`^  ${name}:\\n((?: {4}.*\\n|\\n)*)`, "m"))?.[1];
  expect(body, name).toBeDefined();
  return body!;
}

function quotedArgs(body: string): string[] {
  return [...body.matchAll(/^\s+- (".*")$/gm)].map((match) => JSON.parse(match[1]!) as string);
}

it("offers reviewers every read-only Uberblick tool and only the memory writers", () => {
  const memoryWriters = ["save_memory", "archive_memory"];
  const allowed = tools.filter((tool) => tool.annotations.readOnlyHint).map((tool) => tool.name);
  const expected = [...allowed, ...memoryWriters].sort();
  const issueReviewer = role("issue-reviewer");
  expect(issueReviewer).toContain("runtime-args: &codex-reviewer");
  const codex = issueReviewer.match(/mcp_servers\.uberblick\.enabled_tools=(\[[^\n]*\])'/)?.[1];
  expect(codex).toBeDefined();
  expect((JSON.parse(codex!) as string[]).sort()).toEqual(expected);

  const prReviewer = role("pr-reviewer");
  expect(prReviewer).toContain("codex: *codex-reviewer");
  const [allow, deny] = prReviewer.split("- --disallowedTools");
  expect(deny).toBeDefined();
  const names = (body: string) => quotedArgs(body)
    .filter((arg) => arg.startsWith("mcp__uberblick__"))
    .map((arg) => arg.slice("mcp__uberblick__".length))
    .sort();
  expect(names(allow!)).toEqual(expected);
  expect(names(deny!)).toEqual(tools
    .filter((tool) => !tool.annotations.readOnlyHint && !memoryWriters.includes(tool.name))
    .map((tool) => tool.name)
    .sort());
});

it("keeps other roles' corpus access and reviewers' non-MCP permissions unchanged", () => {
  const preparer = role("issue-preparer");
  const implementer = role("implementer");
  expect(preparer).toContain("runtime-args: &claude-scoped");
  expect(preparer).toContain('"mcp__uberblick__*"');
  expect(role("integrator")).toContain("runtime-args: *claude-scoped");
  expect(implementer).toContain("runtime-args: &codex-scoped");
  expect(implementer).not.toMatch(/enabled_tools|disabled_tools/);

  const withoutMcp = (body: string) => quotedArgs(body).filter((arg) => !arg.startsWith("mcp__uberblick__"));
  expect(withoutMcp(role("pr-reviewer"))).toEqual(withoutMcp(preparer));
});
