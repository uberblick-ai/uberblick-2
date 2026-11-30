import type { ReactElement } from "react";
import type { DirectoryEntry } from "@uberblick/schema";

/** Read-only scope shared by memory rows and the open document. */
export function MemoryScope({ kind, agent, repository, runtime, os, session }: {
  kind: DirectoryEntry["kind"];
  agent: string | undefined;
  repository: string | undefined;
  runtime: string | undefined;
  os: string | undefined;
  session: string | undefined;
}): ReactElement | null {
  if (kind !== "memory") return null;
  return <span className="ub-memory-scope block min-w-0 ub-type-small font-normal text-muted-foreground [overflow-wrap:anywhere]">
    {agent === undefined ? "All agents" : `Agent: ${agent}`}
    {repository !== undefined && <> · Repository: {repository}</>}
    {runtime !== undefined && <> · Runtime: {runtime}</>}
    {os !== undefined && <> · OS: {os}</>}
    {session !== undefined && <> · Session: {session}</>}
  </span>;
}
