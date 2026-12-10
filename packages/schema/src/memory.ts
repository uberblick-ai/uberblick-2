import { githubRepository } from "./github-reference.js";
import type * as Y from "yjs";
import { getBlocksWithInline } from "./blocks.js";
import { getMeta } from "./doc.js";
import { canonicalDocumentUuid } from "./rooms.js";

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

export interface MemoryContent {
  uuid: string;
  title: string;
  description: string | null;
  text: string;
  agent?: string;
  repository?: string;
  runtime?: string;
  os?: string;
  session?: string;
  blocks: ReturnType<typeof getBlocksWithInline>;
}

export interface MemoryReviewInfo {
  reviewedBy: string;
  reviewedAt: number;
  reviewedWhere: "web";
  version: string;
}

export interface MemoryReview extends MemoryReviewInfo {
  content: MemoryContent;
}

export interface MemoryReviewFields {
  memoryReview?: MemoryReviewInfo | undefined;
  memoryReviewChanged?: boolean | undefined;
}

export type MemoryReviewState = "new" | "reviewed" | "changed-since-review" | "due";

export const MEMORY_REVIEW_PERIOD_MS = 90 * 24 * 60 * 60 * 1000;

function memoryContentFields(content: Omit<MemoryContent, "blocks">) {
  return {
    uuid: content.uuid, title: content.title, description: content.description, text: content.text,
    ...(content.agent === undefined ? {} : { agent: content.agent }),
    ...(content.repository === undefined ? {} : { repository: content.repository }),
    ...(content.runtime === undefined ? {} : { runtime: content.runtime }),
    ...(content.os === undefined ? {} : { os: content.os }),
    ...(content.session === undefined ? {} : { session: content.session }),
  };
}

/** Preserve the SHA-256 input used by memory versions before reviews existed. */
export function serializeMemoryContent(content: MemoryContent): string {
  return JSON.stringify({ ...memoryContentFields(content), blocks: content.blocks });
}

/** Comments and discovery metadata are absent from this content-only view. */
export function memoryContent(doc: Y.Doc, uuid?: string): MemoryContent {
  const meta = getMeta(doc, uuid);
  const blocks = getBlocksWithInline(doc);
  return {
    ...memoryContentFields({ ...meta, uuid: uuid ?? meta.uuid, text: blocks.map(({ block }) => block.text).join("\n\n") }),
    blocks,
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function normalizeMemoryReviewInfo(value: unknown): MemoryReviewInfo | null {
  if (!record(value) || typeof value.reviewedBy !== "string" || value.reviewedBy.trim() === "" ||
    typeof value.reviewedAt !== "number" || !Number.isFinite(value.reviewedAt) || Math.abs(value.reviewedAt) > 8.64e15 ||
    value.reviewedWhere !== "web" || typeof value.version !== "string" || !/^[a-f0-9]{64}$/.test(value.version)) return null;
  return { reviewedBy: value.reviewedBy, reviewedAt: value.reviewedAt, reviewedWhere: "web", version: value.version };
}

function jsonValue(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(jsonValue);
  return record(value) && Object.values(value).every(jsonValue);
}

/** Keep complete block snapshots, including fields from newer clients. */
export function normalizeMemoryReview(value: unknown): MemoryReview | null {
  const info = normalizeMemoryReviewInfo(value);
  if (info === null || !record(value) || !record(value.content)) return null;
  const content = value.content;
  if (canonicalDocumentUuid(content.uuid) !== content.uuid || typeof content.title !== "string" ||
    (content.description !== null && typeof content.description !== "string") || typeof content.text !== "string" ||
    !Array.isArray(content.blocks) || !jsonValue(content.blocks) || !content.blocks.every((item) =>
      record(item) && record(item.block) && typeof item.block.id === "string" && typeof item.block.type === "string" &&
      typeof item.block.text === "string" && typeof item.block.rev === "string" && Array.isArray(item.inline))) return null;
  const scope = readMemoryFields("memory", content.agent, content.repository, content.runtime, content.os, content.session);
  for (const key of ["agent", "repository", "runtime", "os", "session"] as const) {
    if (content[key] !== scope[key]) return null;
  }
  if (content.text !== content.blocks.map((item) => item.block.text).join("\n\n")) return null;
  return { ...info, content: { ...memoryContentFields(content as unknown as MemoryContent), blocks: content.blocks as MemoryContent["blocks"] } };
}

/** Exact content comparison retains the collision resistance of the recorded version. */
export function memoryReviewChanged(content: MemoryContent, review?: MemoryReview): boolean {
  return review !== undefined && serializeMemoryContent(content) !== serializeMemoryContent(review.content);
}

export function memoryReviewState(fields: MemoryReviewFields, now = Date.now()): MemoryReviewState {
  if (fields.memoryReview === undefined) return "new";
  if (fields.memoryReviewChanged === true) return "changed-since-review";
  return now - fields.memoryReview.reviewedAt > MEMORY_REVIEW_PERIOD_MS ? "due" : "reviewed";
}

/** Directory caches contain attribution and comparison only, never reviewed text. */
export function readMemoryReviewFields(kind: unknown, value: {
  memoryReview?: unknown; memoryReviewChanged?: unknown;
}): MemoryReviewFields {
  if (kind !== "memory") return {};
  const review = normalizeMemoryReviewInfo(value.memoryReview);
  if (review === null || typeof value.memoryReviewChanged !== "boolean") return {};
  return { memoryReview: review, memoryReviewChanged: value.memoryReviewChanged };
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
