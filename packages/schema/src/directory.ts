/**
 * Discovery comes from this synced workspace room, never local create history.
 * Stubs cache document metadata; hydrated writers repair them on write/connect.
 */

import type * as Y from "yjs";
import { writeDirectoryEntry, reconcileDirectoryArchives, purgeDirectoryArchives } from "./directory-archives.js";
import { readDocumentLifecycle } from "./types.js";
import { canonicalDocumentUuid } from "./rooms.js";
import { readSyncedDocId } from "./synced-doc-id.js";
import { getMeta } from "./doc.js";
import { listAnnotations } from "./annotations.js";
import { decisionApprovalChanged } from "./approval.js";
import { decisionAnswerPreview } from "./decision-answer.js";
import { readCodeChecks } from "./code-check.js";
import {
  normalizeMemoryAgent, normalizeMemoryRepository, normalizeMemoryScopeValue, readMemoryFields,
  normalizeMemorySource, normalizeMemoryConfirmation, readMemoryTraceFields,
  memoryContent, memoryReviewChanged, normalizeMemoryReviewInfo, readMemoryReviewFields,
} from "./memory.js";
import type { MemorySource, MemoryConfirmation, MemoryTraceFields, MemoryReviewInfo, MemoryReviewFields } from "./memory.js";
import { resolveDecisionTopics } from "./decisions.js";
import { canonicalRelatedPages, readRelatedPages } from "./decision-related.js";
import type {
  CodeCheck,
  DirectoryEntry,
  DocMeta,
  DocumentKind,
  DocumentStatus,
} from "./types.js";

/** Whole-object per-uuid writes merge independently; same-key writes use Yjs order. */
export const DIRECTORY_DOCS_KEY = "docs";

/** Grow-only deletion evidence, independent of whole-entry metadata writes. */
export const DIRECTORY_DELETED_KEY = "deleted-docs";

/** UUID-only topic evidence survives deletion of a late record's metadata. */
export const DIRECTORY_DELETED_DECISION_TOPICS_KEY = "deleted-decision-topics";

/** Deleted records retain only the UUID edges that surviving answers traverse. */
export const DIRECTORY_DELETED_DECISION_RECORDS_KEY = "deleted-decision-records";

/** Individual archives survive whole-stub rewrites by older clients. */
export const DIRECTORY_ARCHIVED_RECORDS_KEY = "archived-records";

/** Full related sets survive older clients replacing a decision's whole stub. */
export const DIRECTORY_RELATED_PAGES_KEY = "decision-related-pages";

/** At most one content-only authored stamp per document in this window. */
export const UPDATED_AT_COARSENESS_MS = 5 * 60_000;

/**
 * Per-client max candidates survive losing whole-stub writes. Retained until
 * permanent deletion: one key per uuid/client, resolved by a local index.
 */
const DIRECTORY_UPDATED_AT_KEY = "updatedAt";

interface StoredEntry extends MemoryTraceFields, MemoryReviewFields {
  title: string;
  tags: string[];
  deleted?: boolean;
  createdAt?: number;
  updatedAt?: number;
  description?: string;
  kind?: DocumentKind;
  agent?: string;
  repository?: string;
  runtime?: string;
  os?: string;
  session?: string;
  status?: DocumentStatus;
  openThreadCount?: number;
  code_check?: CodeCheck[];
  governs?: string;
  topic?: string;
  supersedes?: string;
  discussion?: string | null;
  answerPreview?: string | null;
  agentStance?: boolean;
  decidedBy?: string;
  decidedAt?: string;
  approvalChanged?: boolean;
  commentCount?: number;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const left = new Set(a);
  for (const value of b) {
    if (!left.has(value)) return false;
  }
  return true;
}

function sameCodeChecks(a: CodeCheck[] | undefined, b: CodeCheck[]): boolean {
  if (a === undefined || a.length !== b.length) return false;
  const checks = new Map(a.map((check) => [check.repository, check]));
  return b.every((check) => {
    const cached = checks.get(check.repository);
    return cached?.commit === check.commit && cached.checked_at === check.checked_at && cached.result === check.result &&
      cached.rev === check.rev && (cached.paths === undefined ? check.paths === undefined :
        check.paths !== undefined && cached.paths.length === check.paths.length &&
        cached.paths.every((path, index) => path === check.paths?.[index]));
  });
}

/**
 * Compare hydrated metadata and caches even when the document lags the stub;
 * tag order and empty descriptions do not differ. repairDirectoryStub owns
 * tombstones, backfill and stamp coarsening; callers own clocks and write gates.
 */
export function directoryStubDiffers(
  stub: DirectoryEntry | null,
  meta: DocMeta,
  fields?: Partial<DocumentDirectoryFields>,
): boolean {
  return (
    stub === null ||
    stub.title !== meta.title ||
    !sameSet(stub.tags, meta.tags) ||
    (stub.description ?? "") !== (meta.description ?? "") ||
    stub.kind !== meta.kind ||
    stub.status !== meta.status ||
    (meta.kind === "memory" && (stub.agent !== meta.agent || stub.repository !== meta.repository ||
      stub.runtime !== meta.runtime || stub.os !== meta.os || stub.session !== meta.session ||
      JSON.stringify(readMemoryTraceFields(meta.kind, stub)) !== JSON.stringify(readMemoryTraceFields(meta.kind, meta)))) ||
    (meta.kind === "memory" && fields !== undefined && (
      JSON.stringify(stub.memoryReview) !== JSON.stringify(fields.memoryReview ?? undefined) ||
      stub.memoryReviewChanged !== (fields.memoryReviewChanged ?? undefined))) ||
    (fields?.openThreadCount !== undefined && stub.openThreadCount !== fields.openThreadCount) ||
    (meta.kind !== "decision" && fields?.code_check !== undefined && !sameCodeChecks(stub.code_check, fields.code_check)) ||
    (meta.kind === "decision" && (
      stub.governs !== meta.governs ||
      !sameSet(stub.related ?? [], meta.related ?? []) ||
      stub.topic !== meta.topic ||
      stub.supersedes !== meta.supersedes ||
      stub.discussion !== (meta.discussion ?? null) ||
      stub.agentStance !== meta.agentStance ||
      stub.decidedBy !== meta.decidedBy ||
      stub.decidedAt !== meta.decidedAt ||
      (fields !== undefined && stub.approvalChanged !== fields.approvalChanged) ||
      (fields !== undefined && stub.answerPreview !== fields.answerPreview) ||
      (fields !== undefined && stub.commentCount !== fields.commentCount)
    ))
  );
}

/** A stored epoch-millisecond stamp, or undefined when absent or malformed. */
function readStamp(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/**
 * Blank, malformed and absent descriptions share the same public absence.
 */
function readDescription(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

function readCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : undefined;
}

function readRegularCodeChecks(kind: DocumentKind | undefined, value: unknown, cached?: CodeCheck[]): CodeCheck[] | undefined {
  if (kind === "decision") return undefined;
  return readCodeChecks(value === undefined ? cached : value);
}

export function getDirectoryMap(dirDoc: Y.Doc): Y.Map<unknown> {
  return dirDoc.getMap<unknown>(DIRECTORY_DOCS_KEY);
}

/** Reconcile explicit archive intents after a directory update is durable. */
export function enforceDirectoryArchives(dirDoc: Y.Doc): void {
  reconcileDirectoryArchives(dirDoc, getDirectoryMap(dirDoc), new Set(listDeletedDirectoryUuids(dirDoc)));
}

function getUpdatedAtMap(dirDoc: Y.Doc): Y.Map<unknown> {
  return dirDoc.getMap<unknown>(DIRECTORY_UPDATED_AT_KEY);
}

/** Absence is never deletion evidence; only an explicit permanent mark is. */
export function isDirectoryEntryDeleted(dirDoc: Y.Doc, uuid: string): boolean {
  const marks = dirDoc.getMap<unknown>(DIRECTORY_DELETED_KEY);
  if (marks.get(uuid) === true) return true;
  const entry = readStored(getDirectoryMap(dirDoc).get(uuid));
  return entry?.kind === "decision" && entry.topic !== undefined && marks.get(entry.topic) === true;
}

/** Deleted UUIDs remain discoverable for physical replica and hub cleanup. */
export function listDeletedDirectoryUuids(dirDoc: Y.Doc): string[] {
  const marks = dirDoc.getMap<unknown>(DIRECTORY_DELETED_KEY);
  const deleted = new Set([...marks.entries()]
    .filter(([uuid, value]) => readSyncedDocId(uuid, "directory key") !== null && value === true)
    .map(([uuid]) => uuid));
  if (deleted.size === 0) return [];
  for (const [uuid, value] of getDirectoryMap(dirDoc).entries()) {
    if (readSyncedDocId(uuid, "directory key") === null) continue;
    const entry = readStored(value);
    if (entry?.kind === "decision" && entry.topic !== undefined &&
      marks.get(entry.topic) === true) deleted.add(uuid);
  }
  return [...deleted].sort();
}

interface DeletedDecisionRecord {
  topic: string;
  supersedes?: string;
}

function deletedDecisionRecord(dirDoc: Y.Doc, uuid: string): DeletedDecisionRecord | null {
  if (dirDoc.getMap<unknown>(DIRECTORY_DELETED_KEY).get(uuid) !== true) return null;
  const value = dirDoc.getMap<unknown>(DIRECTORY_DELETED_DECISION_RECORDS_KEY).get(uuid);
  if (typeof value !== "object" || value === null) return null;
  const record = value as Partial<DeletedDecisionRecord>;
  if (typeof record.topic !== "string" || canonicalDocumentUuid(record.topic) === null || record.topic === uuid) return null;
  if (record.supersedes !== undefined && (typeof record.supersedes !== "string" || canonicalDocumentUuid(record.supersedes) === null)) return null;
  return { topic: record.topic, ...(record.supersedes === undefined ? {} : { supersedes: record.supersedes }) };
}

/** Public stubs bypass deleted records without rewriting surviving documents. */
function survivingPredecessor(dirDoc: Y.Doc, uuid: string, entry: StoredEntry): string | undefined {
  const topic = entry.topic ?? uuid;
  const visited = new Set([uuid]);
  let next = entry.supersedes;
  while (next !== undefined && !visited.has(next)) {
    visited.add(next);
    const deleted = deletedDecisionRecord(dirDoc, next);
    if (deleted === null || deleted.topic !== topic) return next;
    next = deleted.supersedes;
  }
  return undefined;
}

/** Remove metadata that an unseen whole-entry writer may have reintroduced. */
export function enforceDeletedDirectoryEntries(dirDoc: Y.Doc): void {
  const deleted = new Set(listDeletedDirectoryUuids(dirDoc));
  if (deleted.size === 0) return;
  dirDoc.transact(() => {
    const docs = getDirectoryMap(dirDoc);
    const marks = dirDoc.getMap<unknown>(DIRECTORY_DELETED_KEY);
    const topics = dirDoc.getMap<unknown>(DIRECTORY_DELETED_DECISION_TOPICS_KEY);
    for (const uuid of deleted) {
      const entry = readStored(docs.get(uuid));
      if (entry?.kind === "decision" && entry.topic !== undefined && entry.topic !== uuid &&
        deleted.has(entry.topic) && topics.get(uuid) !== entry.topic) topics.set(uuid, entry.topic);
      if (marks.get(uuid) !== true) marks.set(uuid, true);
      if (docs.has(uuid)) docs.delete(uuid);
      dirDoc.getMap<unknown>(DIRECTORY_RELATED_PAGES_KEY).delete(uuid);
    }
    const stamps = getUpdatedAtMap(dirDoc);
    for (const key of stamps.keys()) {
      const separator = key.lastIndexOf(":");
      if (separator > 0 && deleted.has(key.slice(0, separator))) stamps.delete(key);
    }
    purgeDirectoryArchives(dirDoc, deleted);
  });
}

/** The caller owns access and archive checks; permanent deletion applies to any UUID. */
export function deleteDirectoryEntry(dirDoc: Y.Doc, uuid: string): void {
  dirDoc.transact(() => {
    if (dirDoc.getMap<unknown>(DIRECTORY_DELETED_KEY).get(uuid) !== true) {
      dirDoc.getMap<unknown>(DIRECTORY_DELETED_KEY).set(uuid, true);
    }
    enforceDeletedDirectoryEntries(dirDoc);
  });
}

/** A topic's identity survives; only archived, non-first records can go alone. */
export function deleteDecisionRecord(dirDoc: Y.Doc, uuid: string): boolean {
  const entry = readStored(getDirectoryMap(dirDoc).get(uuid));
  if (entry?.kind !== "decision" || isDirectoryEntryDeleted(dirDoc, uuid) ||
    (entry.topic ?? uuid) === uuid || entry.deleted !== true ||
    !decisionTopicArchived(dirDoc, uuid)) return false;
  const topic = entry.topic ?? uuid;
  dirDoc.transact(() => {
    dirDoc.getMap<unknown>(DIRECTORY_DELETED_DECISION_RECORDS_KEY).set(uuid, {
      topic, ...(entry.supersedes === undefined ? {} : { supersedes: entry.supersedes }),
    });
    dirDoc.getMap<unknown>(DIRECTORY_DELETED_KEY).set(uuid, true);
    enforceDeletedDirectoryEntries(dirDoc);
  });
  return true;
}

/** The caller owns access and whole-topic archive checks, including record archives. */
export function deleteDecisionTopic(dirDoc: Y.Doc, uuid: string): string[] {
  const targets = archiveTargets(dirDoc, uuid);
  dirDoc.transact(() => {
    const marks = dirDoc.getMap<unknown>(DIRECTORY_DELETED_KEY);
    for (const target of targets) {
      if (marks.get(target) !== true) marks.set(target, true);
    }
    enforceDeletedDirectoryEntries(dirDoc);
  });
  return targets;
}

function greaterStamp(
  left: number | undefined,
  right: number | undefined,
): number | undefined {
  if (left === undefined) return right;
  if (right === undefined) return left;
  return Math.max(left, right);
}

function candidateKey(uuid: string, clientId: number): string {
  return `${uuid}:${clientId}`;
}

/** Derived maxima leave the synced, flat per-client stamp map unchanged. */
const updatedAtIndexes = new WeakMap<Y.Doc, Map<string, number>>();

function updatedAtIndex(dirDoc: Y.Doc): Map<string, number> {
  const existing = updatedAtIndexes.get(dirDoc);
  if (existing !== undefined) return existing;
  const resolved = new Map<string, number>();
  const stamps = getUpdatedAtMap(dirDoc);
  const rebuild = () => {
    resolved.clear();
    for (const [key, value] of stamps.entries()) {
      // Single-entry reads accept any suffix, including additional colons.
      const separator = key.indexOf(":");
      const stamp = readStamp(value);
      if (separator < 1 || stamp === undefined) continue;
      const uuid = key.slice(0, separator);
      resolved.set(uuid, Math.max(resolved.get(uuid) ?? -Infinity, stamp));
    }
  };
  updatedAtIndexes.set(dirDoc, resolved);
  // Refresh once per update, before directory observers can read new stubs.
  dirDoc.on("beforeObserverCalls", (transaction: Y.Transaction) => {
    for (const changed of transaction.changed.keys()) {
      if (Object.is(changed, stamps)) {
        rebuild();
        break;
      }
    }
  });
  rebuild();
  return resolved;
}

function recordedUpdatedAt(dirDoc: Y.Doc, uuid: string): number | undefined {
  return updatedAtIndex(dirDoc).get(uuid);
}

function recordedUpdatedAts(dirDoc: Y.Doc): Map<string, number> {
  const resolved = new Map<string, number>();
  for (const [key, value] of getUpdatedAtMap(dirDoc).entries()) {
    const separator = key.lastIndexOf(":");
    const stamp = readStamp(value);
    if (separator < 1 || stamp === undefined) continue;
    const uuid = key.slice(0, separator);
    const greater = greaterStamp(resolved.get(uuid), stamp);
    if (greater !== undefined) resolved.set(uuid, greater);
  }
  return resolved;
}

function withResolvedUpdatedAt(
  stored: StoredEntry | null,
  recorded: number | undefined,
): StoredEntry | null {
  if (stored === null) return null;
  const updatedAt = greaterStamp(stored.updatedAt, recorded);
  return {
    ...stored,
    ...(updatedAt === undefined ? {} : { updatedAt }),
  };
}

const DECISION_CACHE_KEYS = [
  "governs", "topic", "supersedes", "agentStance", "decidedBy",
  "decidedAt", "approvalChanged", "commentCount", "answerPreview", "discussion",
] as const;

/** Tolerant reads of the decision-only cache; unknown foreign values vanish. */
function readDecisionFields(value: Record<string, unknown>): Partial<StoredEntry> {
  const fields: Partial<StoredEntry> = {};
  for (const key of ["governs", "topic", "supersedes"] as const) {
    const uuid = canonicalDocumentUuid(value[key]);
    if (uuid !== null) fields[key] = uuid;
  }
  const discussion = canonicalDocumentUuid(value.discussion);
  if (value.discussion === null || discussion !== null) fields.discussion = discussion;
  if (value.answerPreview === null || typeof value.answerPreview === "string") fields.answerPreview = value.answerPreview;
  for (const key of ["decidedBy", "decidedAt"] as const) {
    const text = value[key];
    if (typeof text === "string" && text.trim() !== "") fields[key] = text;
  }
  if (typeof value.agentStance === "boolean") fields.agentStance = value.agentStance;
  if (typeof value.approvalChanged === "boolean") fields.approvalChanged = value.approvalChanged;
  const commentCount = readCount(value.commentCount);
  if (commentCount !== undefined) fields.commentCount = commentCount;
  return fields;
}

function readStored(value: unknown): StoredEntry | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as Partial<StoredEntry>;
  const tags = Array.isArray(candidate.tags)
    ? candidate.tags.filter((tag): tag is string => typeof tag === "string")
    : [];
  const title = typeof candidate.title === "string" ? candidate.title : "";
  const createdAt = readStamp(candidate.createdAt);
  const updatedAt = readStamp(candidate.updatedAt);
  const description = readDescription(candidate.description);
  const lifecycle = readDocumentLifecycle(candidate.kind, candidate.status);
  const openThreadCount = readCount(candidate.openThreadCount);
  const codeCheck = readRegularCodeChecks(lifecycle.kind, candidate.code_check);
  return {
    title,
    tags,
    ...(candidate.deleted === true ? { deleted: true as const } : {}),
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(description === undefined ? {} : { description }),
    ...lifecycle,
    ...readMemoryFields(lifecycle.kind, candidate.agent, candidate.repository,
      candidate.runtime, candidate.os, candidate.session),
    ...readMemoryTraceFields(lifecycle.kind, candidate),
    ...readMemoryReviewFields(lifecycle.kind, candidate),
    ...(openThreadCount === undefined ? {} : { openThreadCount }),
    ...(codeCheck === undefined ? {} : { code_check: codeCheck }),
    ...(lifecycle.kind === "decision" ? readDecisionFields(value as Record<string, unknown>) : {}),
  };
}

/**
 * Whole-object rewrites must carry timestamps, description and lifecycle/cache
 * fields they do not restate, or those fields are erased.
 */
function carryForward(next: StoredEntry, from: StoredEntry | null): StoredEntry {
  return {
    ...next,
    ...(from?.createdAt === undefined ? {} : { createdAt: from.createdAt }),
    ...(from?.updatedAt === undefined ? {} : { updatedAt: from.updatedAt }),
    ...(from?.description === undefined
      ? {}
      : { description: from.description }),
    ...(from?.kind === undefined ? {} : { kind: from.kind }),
    ...(from?.status === undefined ? {} : { status: from.status }),
    ...readMemoryFields(from?.kind, from?.agent, from?.repository, from?.runtime, from?.os, from?.session),
    ...readMemoryTraceFields(from?.kind, from ?? {}),
    ...readMemoryReviewFields(from?.kind, from ?? {}),
    ...(from?.openThreadCount === undefined ? {} : { openThreadCount: from.openThreadCount }),
    ...(from?.kind === "decision" || from?.code_check === undefined ? {} : { code_check: from.code_check }),
    ...(from?.kind === "decision" ? readDecisionFields(from as unknown as Record<string, unknown>) : {}),
  };
}

export interface DirectoryUpsert {
  uuid: string;
  title: string;
  tags?: string[];
  /**
   * Optional replica-clock epoch ms, a display hint rather than audit history.
   * Existing values survive repeat writes; omitted values may be backfilled.
   */
  createdAt?: number;
  /**
   * Optional authored-change epoch ms; clocks are display hints, not history.
   * Lower, missing or malformed candidates cannot lower the resolved maximum.
   * Cache-only repairs may omit it; clock catch-up alone produces no update.
   */
  updatedAt?: number;
  /**
   * Omission preserves the cache; empty string clears it. Hydrated repairs
   * state the description explicitly to propagate deliberate removal.
   */
  description?: string;
  /**
   * The document's record shape. Omission carries the cached value forward;
   * the empty string clears both kind and status.
   */
  kind?: DocumentKind | "";
  /** Memory-only scope: omission preserves, null/blank clears. */
  agent?: string | null;
  repository?: string | null;
  runtime?: string | null;
  os?: string | null;
  session?: string | null;
  /** Memory-only traces: omission preserves, null clears. */
  memorySource?: MemorySource | null;
  memorySourceVersion?: string | null;
  memoryConfirmation?: MemoryConfirmation | null;
  memoryArchiveSource?: MemorySource | null;
  /** Memory-only review cache: omission preserves, null clears. */
  memoryReview?: MemoryReviewInfo | null | undefined;
  memoryReviewChanged?: boolean | null | undefined;
  /**
   * The document's lifecycle state. Omission carries it forward; the empty
   * string clears only status. Pair validation belongs to the document setters.
   */
  status?: DocumentStatus | "";
  /** Omission preserves the cache; null clears it to unknown. */
  openThreadCount?: number | null;
  /** Non-decision cache: omission preserves it, null clears it to unknown. */
  code_check?: CodeCheck[] | null;
  /** Decision-only fields: omission preserves, null/empty clears. */
  governs?: string | null;
  /** Full immutable set, stored outside replaceable stubs; omission preserves it. */
  related?: string[] | null;
  topic?: string | null;
  supersedes?: string | null;
  discussion?: string | null;
  answerPreview?: string | null;
  agentStance?: boolean | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
  approvalChanged?: boolean | null;
  commentCount?: number | null;
}

export type DecisionDirectoryFields = Pick<DirectoryUpsert,
  "governs" | "related" | "topic" | "supersedes" | "agentStance" |
  "decidedBy" | "decidedAt" | "approvalChanged" | "commentCount" | "answerPreview" | "discussion">;

export type DocumentDirectoryFields = DecisionDirectoryFields & Pick<DirectoryUpsert,
  "agent" | "repository" | "runtime" | "os" | "session" |
  "memorySource" | "memorySourceVersion" | "memoryConfirmation" | "memoryArchiveSource" |
  "memoryReview" | "memoryReviewChanged"> & {
    openThreadCount: number; code_check?: CodeCheck[];
  };

/** Hydrated writers recompute every document cache instead of carrying stale values. */
export function documentDirectoryFields(doc: Y.Doc, authoritativeUuid?: string): DocumentDirectoryFields {
  const meta = getMeta(doc, authoritativeUuid);
  return {
    ...decisionDirectoryFields(doc, authoritativeUuid),
    ...(meta.kind === "memory" ? {
      agent: meta.agent ?? null, repository: meta.repository ?? null,
      runtime: meta.runtime ?? null, os: meta.os ?? null, session: meta.session ?? null,
      memorySource: meta.memorySource ?? null, memorySourceVersion: meta.memorySourceVersion ?? null,
      memoryConfirmation: meta.memoryConfirmation ?? null, memoryArchiveSource: meta.memoryArchiveSource ?? null,
      memoryReview: meta.memoryReview === undefined ? null : normalizeMemoryReviewInfo(meta.memoryReview),
      memoryReviewChanged: meta.memoryReview === undefined ? null : memoryReviewChanged(memoryContent(doc, authoritativeUuid), meta.memoryReview),
    } : {}),
    openThreadCount: listAnnotations(doc).filter((thread) => thread.resolved !== true).length,
    ...(meta.kind === "decision" ? {} : { code_check: meta.code_check ?? [] }),
  };
}

/** Complete hydrated stub fields, including explicit clears of absent metadata. */
export function documentStubFields(doc: Y.Doc, authoritativeUuid?: string) {
  const meta = getMeta(doc, authoritativeUuid);
  return {
    uuid: meta.uuid,
    title: meta.title,
    tags: meta.tags,
    description: meta.description ?? "",
    kind: meta.kind ?? "",
    status: meta.status ?? "",
    ...documentDirectoryFields(doc, authoritativeUuid),
  } satisfies DirectoryUpsert;
}

/**
 * Repair a hydrated document's cache without reviving ordinary archives or
 * permanently deleted UUIDs. Decision and memory caches still repair while archived.
 * Call only after the caller's directory sync and write gates admit the repair.
 * changedAt is the authored change time, or null for receipt, replay or restore;
 * now supplies createdAt backfill independently of a delayed authored stamp.
 */
// known limit: older writers erase memory stub scope, traces and review until a current replica opens the room; revisit when all supported clients preserve them.
export function repairDirectoryStub(
  doc: Y.Doc,
  directory: Y.Doc,
  uuid: string,
  { now, changedAt, coarsenessMs }: { now: number; changedAt: number | null; coarsenessMs: number },
): void {
  const meta = getMeta(doc, uuid);
  if (meta.uuid === "" || isDirectoryEntryDeleted(directory, uuid)) return;
  const stored = withResolvedUpdatedAt(readStored(getDirectoryMap(directory).get(uuid)), recordedUpdatedAt(directory, uuid));
  const stub = stored === null ? null : toEntry(uuid, stored, directory, false, false);
  if (stub?.deleted === true && meta.kind !== "decision" && meta.kind !== "memory") return;

  const fields = documentStubFields(doc, uuid);
  const metaChanged = directoryStubDiffers(stub, meta, fields);
  // The resolved maximum survives losing whole-entry writes and suppresses a
  // window another replica already stamped, including future-skewed clocks.
  const staleStamp = stub?.updatedAt === undefined ||
    (changedAt !== null && changedAt - stub.updatedAt >= coarsenessMs);
  const stamp = changedAt !== null && (metaChanged || staleStamp);
  if (!metaChanged && !stamp && stub?.createdAt !== undefined) return;

  upsertDirectoryEntry(directory, {
    ...fields,
    createdAt: now,
    ...(stamp ? { updatedAt: changedAt } : {}),
  });
}

/** Hydrated writers restate every decision cache, including deliberate clears. */
export function decisionDirectoryFields(doc: Y.Doc, authoritativeUuid?: string): DecisionDirectoryFields {
  const meta = getMeta(doc, authoritativeUuid);
  if (meta.kind !== "decision") return {};
  return {
    governs: meta.governs ?? null,
    related: meta.related ?? null,
    topic: meta.topic ?? meta.uuid,
    supersedes: meta.supersedes ?? null,
    discussion: meta.discussion ?? null,
    answerPreview: decisionAnswerPreview(doc),
    agentStance: meta.agentStance ?? null,
    decidedBy: meta.decidedBy ?? null,
    decidedAt: meta.decidedAt ?? null,
    approvalChanged: decisionApprovalChanged(doc),
    commentCount: listAnnotations(doc).reduce((count, thread) => count + thread.comments.length, 0),
  };
}

function cacheRelatedPages(dirDoc: Y.Doc, entry: DirectoryUpsert, next: StoredEntry): void {
  if (next.kind !== "decision" || entry.related === undefined) return;
  const related = canonicalRelatedPages(entry.related);
  const pages = dirDoc.getMap<unknown>(DIRECTORY_RELATED_PAGES_KEY);
  if (related === null) {
    if (entry.related === null) pages.delete(entry.uuid);
    return;
  }
  if (!sameSet(readRelatedPages(pages.get(entry.uuid), undefined), related)) {
    pages.set(entry.uuid, related);
  }
  const first = related[0];
  if (first !== undefined) next.governs = first;
}

function memoryScope(kind: DocumentKind | undefined, entry: DirectoryUpsert, existing: StoredEntry | null) {
  return readMemoryFields(kind,
    entry.agent === undefined ? existing?.agent : entry.agent,
    entry.repository === undefined ? existing?.repository : entry.repository,
    entry.runtime === undefined ? existing?.runtime : entry.runtime,
    entry.os === undefined ? existing?.os : entry.os,
    entry.session === undefined ? existing?.session : entry.session);
}

const MEMORY_TRACE_KEYS = ["memorySource", "memorySourceVersion", "memoryConfirmation", "memoryArchiveSource"] as const;

function memoryTrace(kind: DocumentKind | undefined, entry: DirectoryUpsert, existing: StoredEntry | null) {
  const cache: Record<string, unknown> = {};
  for (const key of MEMORY_TRACE_KEYS) cache[key] = entry[key] === undefined ? existing?.[key] : entry[key];
  return readMemoryTraceFields(kind, cache);
}

function memoryReviewCache(kind: DocumentKind | undefined, entry: DirectoryUpsert, existing: StoredEntry | null) {
  return readMemoryReviewFields(kind, {
    memoryReview: entry.memoryReview === undefined ? existing?.memoryReview : entry.memoryReview,
    memoryReviewChanged: entry.memoryReviewChanged === undefined ? existing?.memoryReviewChanged : entry.memoryReviewChanged,
  });
}

/**
 * Metadata writes preserve observed archives. Separate causal archive evidence
 * also holds against unseen current writers when replicas reconcile updates.
 */
export function upsertDirectoryEntry(
  dirDoc: Y.Doc,
  entry: DirectoryUpsert,
): void {
  if (entry.agent !== undefined && entry.agent !== null && normalizeMemoryAgent(entry.agent) === null) {
    throw new Error("Invalid memory agent");
  }
  if (entry.repository !== undefined && entry.repository !== null && normalizeMemoryRepository(entry.repository) === null) {
    throw new Error("Invalid memory repository");
  }
  for (const field of ["runtime", "os", "session"] as const) {
    const value = entry[field];
    if (value !== undefined && value !== null && normalizeMemoryScopeValue(value) === null) {
      throw new Error(`Invalid memory ${field}`);
    }
  }
  for (const field of ["memorySource", "memoryArchiveSource"] as const) {
    const value = entry[field];
    if (value !== undefined && value !== null && normalizeMemorySource(value) === null) {
      throw new Error(`Invalid ${field}`);
    }
  }
  if (entry.memorySourceVersion !== undefined && entry.memorySourceVersion !== null &&
    (typeof entry.memorySourceVersion !== "string" || entry.memorySourceVersion === "")) {
    throw new Error("Invalid memory source version");
  }
  if (entry.memoryConfirmation !== undefined && entry.memoryConfirmation !== null &&
    normalizeMemoryConfirmation(entry.memoryConfirmation) === null) {
    throw new Error("Invalid memory confirmation");
  }
  if (entry.memoryReview !== undefined && entry.memoryReview !== null && normalizeMemoryReviewInfo(entry.memoryReview) === null) {
    throw new Error("Invalid memory review");
  }
  if (entry.memoryReviewChanged !== undefined && entry.memoryReviewChanged !== null && typeof entry.memoryReviewChanged !== "boolean") {
    throw new Error("Invalid memory review comparison");
  }
  if (isDirectoryEntryDeleted(dirDoc, entry.uuid)) return;
  const docs = getDirectoryMap(dirDoc);
  dirDoc.transact(() => {
    const existing = withResolvedUpdatedAt(
      readStored(docs.get(entry.uuid)),
      recordedUpdatedAt(dirDoc, entry.uuid),
    );
    const createdAt = existing?.createdAt ?? entry.createdAt;
    const candidate = readStamp(entry.updatedAt);
    const updatedAt = greaterStamp(existing?.updatedAt, candidate);
    if (
      candidate !== undefined &&
      (existing?.updatedAt === undefined || candidate > existing.updatedAt)
    ) {
      getUpdatedAtMap(dirDoc).set(
        candidateKey(entry.uuid, dirDoc.clientID),
        candidate,
      );
      // Nested helpers read before observers run at the outer transaction's end.
      updatedAtIndex(dirDoc).set(entry.uuid, candidate);
    }
    const description = readDescription(
      entry.description ?? existing?.description,
    );
    const kind =
      entry.kind === "" ? undefined : (entry.kind ?? existing?.kind);
    const status =
      entry.kind === "" || entry.status === ""
        ? undefined
        : (entry.status ?? existing?.status);
    const openThreadCount = readCount(
      entry.openThreadCount === undefined ? existing?.openThreadCount : entry.openThreadCount,
    );
    const codeCheck = readRegularCodeChecks(kind, entry.code_check, existing?.code_check);
    const cache: Record<string, unknown> = {};
    for (const key of DECISION_CACHE_KEYS) cache[key] = entry[key] === undefined ? existing?.[key] : entry[key];
    const next: StoredEntry = {
      title: entry.title,
      tags: [...(entry.tags ?? [])],
      ...(existing?.deleted === true ? { deleted: true as const } : {}),
      ...(createdAt === undefined ? {} : { createdAt }),
      ...(updatedAt === undefined ? {} : { updatedAt }),
      ...(description === undefined ? {} : { description }),
      ...(kind === undefined ? {} : { kind }),
      ...(status === undefined ? {} : { status }),
      ...memoryScope(kind, entry, existing),
      ...memoryTrace(kind, entry, existing),
      ...memoryReviewCache(kind, entry, existing),
      ...(openThreadCount === undefined ? {} : { openThreadCount }),
      ...(codeCheck === undefined ? {} : { code_check: codeCheck }),
      ...(kind === "decision" ? readDecisionFields(cache) : {}),
    };
    cacheRelatedPages(dirDoc, entry, next);
    writeDirectoryEntry(dirDoc, docs, entry.uuid, next);
  });
}

/**
 * Keep entries in the map so deletion replicates, even when it overtakes creation.
 */
function tombstoneOneDirectoryEntry(dirDoc: Y.Doc, uuid: string, topic?: string): void {
  if (isDirectoryEntryDeleted(dirDoc, uuid)) return;
  const docs = getDirectoryMap(dirDoc);
  dirDoc.transact(() => {
    const existing = withResolvedUpdatedAt(
      readStored(docs.get(uuid)),
      recordedUpdatedAt(dirDoc, uuid),
    );
    writeDirectoryEntry(dirDoc, docs,
      uuid,
      carryForward(
        {
          title: existing?.title ?? "",
          tags: existing?.tags ?? [],
          deleted: true,
          // A missing first record still owns its decision topic's lifecycle.
          ...(existing === null && topic !== undefined ? { kind: "decision" as const, topic } : {}),
        },
        existing,
      ) satisfies StoredEntry,
      "archive",
    );
  });
}

/**
 * Only an observed tombstone is lifted; live/unknown entries produce no update.
 * Preserve all cached fields. Restore removes observed archive intents;
 * a concurrent unseen archive intent survives.
 */
function restoreOneDirectoryEntry(dirDoc: Y.Doc, uuid: string): void {
  if (isDirectoryEntryDeleted(dirDoc, uuid)) return;
  const docs = getDirectoryMap(dirDoc);
  const existing = withResolvedUpdatedAt(
    readStored(docs.get(uuid)),
    recordedUpdatedAt(dirDoc, uuid),
  );
  if (existing?.deleted !== true) {
    return;
  }
  dirDoc.transact(() => {
    writeDirectoryEntry(dirDoc, docs,
      uuid,
      carryForward(
        { title: existing.title, tags: existing.tags },
        existing,
      ) satisfies StoredEntry,
      "restore",
    );
  });
}

/** First-record authority for a decision topic; ordinary records own their state. */
export function decisionTopicArchived(dirDoc: Y.Doc, uuid: string): boolean {
  const entry = readStored(getDirectoryMap(dirDoc).get(uuid));
  if (entry?.kind !== "decision") return entry?.deleted === true;
  return readStored(getDirectoryMap(dirDoc).get(entry.topic ?? uuid))?.deleted === true;
}

/** A record's own archive is distinct from its topic's archive authority. */
export function isDirectoryEntryArchived(dirDoc: Y.Doc, uuid: string): boolean {
  return decisionTopicArchived(dirDoc, uuid) || getDirectoryEntry(dirDoc, uuid)?.recordArchived === true;
}

/** Preserve the whole graph; never archive an answer in force or in conflict. */
export function tombstoneDecisionRecord(dirDoc: Y.Doc, uuid: string): boolean {
  const topic = resolveDecisionTopics(dirDoc).find((candidate) => candidate.allRecords.some((record) => record.uuid === uuid));
  if (topic === undefined || topic.archived || topic.records.length < 2 ||
    !topic.records.some((record) => record.uuid === uuid) ||
    topic.inForce?.uuid === uuid || topic.conflicts.some((record) => record.uuid === uuid)) return false;
  dirDoc.getMap<unknown>(DIRECTORY_ARCHIVED_RECORDS_KEY).set(uuid, true);
  return true;
}

/** All observed topic records, including the authority even if its stub is missing. */
function archiveTargets(dirDoc: Y.Doc, uuid: string): string[] {
  const entry = getDirectoryEntry(dirDoc, uuid);
  if (entry?.kind !== "decision") return [uuid];
  const topic = entry.topic ?? entry.uuid;
  const records = listDirectory(dirDoc, { includeDeleted: true })
    .filter((record) => record.kind === "decision" && (record.topic ?? record.uuid) === topic)
    .map((record) => record.uuid).sort();
  return [topic, ...records.filter((record) => record !== topic)];
}

/** Archive a decision's whole topic; directory-only writes retain all caches. */
export function tombstoneDirectoryEntry(dirDoc: Y.Doc, uuid: string): string[] {
  const targets = archiveTargets(dirDoc, uuid);
  const entry = getDirectoryEntry(dirDoc, uuid);
  const topic = entry?.kind === "decision" ? (entry.topic ?? entry.uuid) : undefined;
  dirDoc.transact(() => { for (const target of targets) tombstoneOneDirectoryEntry(dirDoc, target, topic); });
  return targets;
}

/** Restore the topic first, or one individually archived record in a live topic. */
export function restoreDirectoryEntry(dirDoc: Y.Doc, uuid: string): string[] {
  const entry = getDirectoryEntry(dirDoc, uuid);
  if (entry?.kind === "decision" && !decisionTopicArchived(dirDoc, uuid)) {
    if (dirDoc.getMap<unknown>(DIRECTORY_ARCHIVED_RECORDS_KEY).get(uuid) !== true) return [];
    dirDoc.getMap<unknown>(DIRECTORY_ARCHIVED_RECORDS_KEY).delete(uuid);
    return [uuid];
  }
  const targets = archiveTargets(dirDoc, uuid);
  dirDoc.transact(() => { for (const target of targets) restoreOneDirectoryEntry(dirDoc, target); });
  return targets;
}

export interface ListDirectoryOptions {
  /** Include tombstoned entries. Default false. */
  includeDeleted?: boolean;
}

function toEntry(uuid: string, stored: StoredEntry, dirDoc: Y.Doc, recordArchived = false, projectPredecessor = true): DirectoryEntry {
  const related = stored.kind === "decision"
    ? readRelatedPages(dirDoc.getMap<unknown>(DIRECTORY_RELATED_PAGES_KEY).get(uuid), stored.governs) : [];
  const decisionFields = stored.kind === "decision" ? readDecisionFields(stored as unknown as Record<string, unknown>) : {};
  if (stored.kind === "decision" && projectPredecessor) {
    const supersedes = survivingPredecessor(dirDoc, uuid, stored);
    if (supersedes === undefined) delete decisionFields.supersedes;
    else decisionFields.supersedes = supersedes;
  }
  return {
    uuid,
    title: stored.title,
    tags: stored.tags,
    ...(stored.deleted === true ? { deleted: true as const } : {}),
    ...(stored.kind === "decision" && recordArchived ? { recordArchived: true as const } : {}),
    ...(stored.createdAt === undefined ? {} : { createdAt: stored.createdAt }),
    ...(stored.updatedAt === undefined ? {} : { updatedAt: stored.updatedAt }),
    ...(stored.description === undefined
      ? {}
      : { description: stored.description }),
    ...(stored.kind === undefined ? {} : { kind: stored.kind }),
    ...(stored.status === undefined ? {} : { status: stored.status }),
    ...readMemoryFields(stored.kind, stored.agent, stored.repository, stored.runtime, stored.os, stored.session),
    ...readMemoryTraceFields(stored.kind, stored),
    ...readMemoryReviewFields(stored.kind, stored),
    ...(stored.openThreadCount === undefined ? {} : { openThreadCount: stored.openThreadCount }),
    ...(stored.kind === "decision" || stored.code_check === undefined ? {} : { code_check: stored.code_check }),
    ...decisionFields,
    ...(related.length > 0 ? { governs: related[0], related } : {}),
  };
}

/** One entry by uuid, or null when unknown or permanently deleted. Archives remain readable. */
export function getDirectoryEntry(
  dirDoc: Y.Doc,
  uuid: string,
): DirectoryEntry | null {
  if (readSyncedDocId(uuid, "directory key") === null) return null;
  if (isDirectoryEntryDeleted(dirDoc, uuid)) return null;
  const stored = withResolvedUpdatedAt(
    readStored(getDirectoryMap(dirDoc).get(uuid)),
    recordedUpdatedAt(dirDoc, uuid),
  );
  if (stored === null) return null;
  if (stored.kind === "decision" && dirDoc.getMap<unknown>(DIRECTORY_ARCHIVED_RECORDS_KEY).get(uuid) === true) {
    return listDirectory(dirDoc, { includeDeleted: true }).find((entry) => entry.uuid === uuid) ?? null;
  }
  return toEntry(uuid, stored, dirDoc);
}

/**
 * Replica-stable code-unit order: title, then uuid. Deliberately `<` / `>`,
 * not locale collation, so the web list and `list_docs` agree on every replica.
 */
export function compareDirectoryEntries(
  a: Pick<DirectoryEntry, "title" | "uuid">,
  b: Pick<DirectoryEntry, "title" | "uuid">,
): number {
  if (a.title !== b.title) return a.title < b.title ? -1 : 1;
  return a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0;
}

/** List entries in {@link compareDirectoryEntries} order. */
export function listDirectory(
  dirDoc: Y.Doc,
  options: ListDirectoryOptions = {},
): DirectoryEntry[] {
  const includeDeleted = options.includeDeleted ?? false;
  const out: DirectoryEntry[] = [];
  const updatedAts = recordedUpdatedAts(dirDoc);
  for (const [uuid, value] of getDirectoryMap(dirDoc).entries()) {
    if (readSyncedDocId(uuid, "directory key") === null) continue;
    if (isDirectoryEntryDeleted(dirDoc, uuid)) continue;
    const stored = withResolvedUpdatedAt(
      readStored(value),
      updatedAts.get(uuid),
    );
    if (stored === null) continue;
    out.push(toEntry(uuid, stored, dirDoc, dirDoc.getMap<unknown>(DIRECTORY_ARCHIVED_RECORDS_KEY).get(uuid) === true));
  }
  const archivedRecords = new Set(out.some((entry) => entry.recordArchived === true)
    ? resolveDecisionTopics(out).flatMap((topic) => topic.archivedRecords.map((record) => record.uuid)) : []);
  const normalized = out.flatMap((entry) => {
    const recordArchived = archivedRecords.has(entry.uuid);
    if (!includeDeleted && (recordArchived || (entry.kind === "decision"
      ? readStored(getDirectoryMap(dirDoc).get(entry.topic ?? entry.uuid))?.deleted === true
      : entry.deleted === true))) return [];
    if (entry.recordArchived === true && !recordArchived) {
      const { recordArchived: _archive, ...visible } = entry;
      return [visible];
    }
    return [entry];
  });
  normalized.sort(compareDirectoryEntries);
  return normalized;
}
