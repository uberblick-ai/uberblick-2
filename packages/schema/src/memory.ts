import { githubRepository } from "./github-reference.js";

export const MEMORY_RUNTIMES = ["claude", "codex"] as const;
export const MEMORY_OS = ["linux", "macos", "windows"] as const;
export const MEMORY_SESSIONS = ["headless", "interactive"] as const;

export interface MemorySource {
  reference?: string;
  run?: string;
}

export interface MemoryConfirmation {
  version: string;
  confirmedAt: number;
  source?: MemorySource;
}

export interface MemoryTraceFields {
  memorySource?: MemorySource;
  memorySourceVersion?: string;
  memoryConfirmation?: MemoryConfirmation;
  memoryArchiveSource?: MemorySource;
}

/** Caller-stated trace identifiers deliberately exclude addresses and free text. */
export function normalizeMemorySource(value: unknown): MemorySource | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (Object.keys(candidate).some((key) => key !== "reference" && key !== "run")) return null;
  const source: MemorySource = {};
  if (candidate.reference !== undefined) {
    if (typeof candidate.reference !== "string") return null;
    const match = /^([^#]+)#([1-9][0-9]*)$/.exec(candidate.reference);
    if (match?.[0] !== candidate.reference) return null;
    const repository = normalizeMemoryRepository(match?.[1]);
    if (!repository || match?.[2] === undefined) return null;
    source.reference = `${repository}#${match[2]}`;
  }
  if (candidate.run !== undefined) {
    if (typeof candidate.run !== "string" || /^[A-Za-z0-9_-]{1,128}$/.exec(candidate.run)?.[0] !== candidate.run) return null;
    source.run = candidate.run;
  }
  return source.reference === undefined && source.run === undefined ? null : source;
}

export function normalizeMemoryConfirmation(value: unknown): MemoryConfirmation | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (Object.keys(candidate).some((key) => key !== "version" && key !== "confirmedAt" && key !== "source")) return null;
  if (typeof candidate.version !== "string" || candidate.version === "" ||
    typeof candidate.confirmedAt !== "number" || !Number.isFinite(candidate.confirmedAt)) return null;
  const source = candidate.source === undefined ? undefined : normalizeMemorySource(candidate.source);
  if (source === null) return null;
  return {
    version: candidate.version,
    confirmedAt: candidate.confirmedAt,
    ...(source === undefined ? {} : { source }),
  };
}

/** Tolerant trace reads never expose partial authorship or foreign-kind metadata. */
export function readMemoryTraceFields(kind: unknown, value: {
  memorySource?: unknown;
  memorySourceVersion?: unknown;
  memoryConfirmation?: unknown;
  memoryArchiveSource?: unknown;
}): MemoryTraceFields {
  if (kind !== "memory") return {};
  const source = normalizeMemorySource(value.memorySource);
  const confirmation = normalizeMemoryConfirmation(value.memoryConfirmation);
  const archiveSource = normalizeMemorySource(value.memoryArchiveSource);
  return {
    ...(source !== null && typeof value.memorySourceVersion === "string" && value.memorySourceVersion !== ""
      ? { memorySource: source, memorySourceVersion: value.memorySourceVersion } : {}),
    ...(confirmation === null ? {} : { memoryConfirmation: confirmation }),
    ...(archiveSource === null ? {} : { memoryArchiveSource: archiveSource }),
  };
}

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
