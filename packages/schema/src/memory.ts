import { githubRepository } from "./github-reference.js";

export const MEMORY_RUNTIMES = ["claude", "codex"] as const;
export const MEMORY_OS = ["linux", "macos", "windows"] as const;
export const MEMORY_SESSIONS = ["headless", "interactive"] as const;

/** Readers retain values introduced by later releases without admitting malformed scope. */
export function normalizeMemoryScopeValue(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.trim() === "") return "";
  return /^[a-z][a-z0-9-]*$/.test(value) ? value : null;
}

function normalizeListedScope(value: unknown, allowed: readonly string[]): string | null {
  const normalized = normalizeMemoryScopeValue(value);
  return normalized === "" || (normalized !== null && allowed.includes(normalized)) ? normalized : null;
}

export function normalizeMemoryRuntime(value: unknown): string | null {
  return normalizeListedScope(value, MEMORY_RUNTIMES);
}

export function normalizeMemoryOs(value: unknown): string | null {
  return normalizeListedScope(value, MEMORY_OS);
}

export function normalizeMemorySession(value: unknown): string | null {
  return normalizeListedScope(value, MEMORY_SESSIONS);
}

/** Blank values clear scope; names remain free text rather than a role registry. */
export function normalizeMemoryAgent(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.trim() === "") return "";
  return value.trim() === value && !/\p{Uppercase}|\p{Lt}/u.test(value) ? value : null;
}

/** Accept exactly the owner/name form used by code checks. */
export function normalizeMemoryRepository(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.trim() === "") return "";
  const repository = githubRepository(value);
  return repository !== null && repository.toLowerCase() === value.toLowerCase()
    ? repository.toLowerCase() : null;
}

/** Foreign or mismatched scope never leaks into another document kind. */
export function readMemoryFields(
  kind: unknown, agent: unknown, repository: unknown,
  runtime?: unknown, os?: unknown, session?: unknown,
): {
  agent?: string;
  repository?: string;
  runtime?: string;
  os?: string;
  session?: string;
} {
  if (kind !== "memory") return {};
  const name = normalizeMemoryAgent(agent);
  const repo = normalizeMemoryRepository(repository);
  const executionRuntime = normalizeMemoryScopeValue(runtime);
  const operatingSystem = normalizeMemoryScopeValue(os);
  const sessionType = normalizeMemoryScopeValue(session);
  return {
    ...(name ? { agent: name } : {}),
    ...(repo ? { repository: repo } : {}),
    ...(executionRuntime ? { runtime: executionRuntime } : {}),
    ...(operatingSystem ? { os: operatingSystem } : {}),
    ...(sessionType ? { session: sessionType } : {}),
  };
}
