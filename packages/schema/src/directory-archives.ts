import * as Y from "yjs";

const ARCHIVES = "directory-archives";
const WRITERS = "directory-current-writers";
const OBSERVED = "directory-observed-archives";

interface Archive { uuid: string }
interface Observed { uuid: string; archives: string[] }

const pending = new WeakMap<Y.Doc, Set<string>>();

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined;
}

function changedEntries(doc: Y.Doc, docs: Y.Map<unknown>): Set<string> {
  let dirty = pending.get(doc);
  if (dirty !== undefined) return dirty;
  dirty = new Set<string>();
  pending.set(doc, dirty);
  const entries = dirty;
  docs.observe(event => { for (const uuid of event.keysChanged) entries.add(uuid); });
  for (const name of [ARCHIVES, OBSERVED]) {
    const map = doc.getMap<unknown>(name);
    for (const value of map.values()) {
      const uuid = object(value)?.uuid;
      if (typeof uuid === "string") entries.add(uuid);
    }
    map.observe(event => {
      for (const [key, change] of event.changes.keys) {
        const uuid = object(map.get(key) ?? change.oldValue)?.uuid;
        if (typeof uuid === "string") entries.add(uuid);
      }
    });
  }
  return dirty;
}

function itemKey(id: Y.ID): string { return `${id.client}:${id.clock}`; }

function archives(doc: Y.Doc, uuid: string): Set<string> {
  const held = new Set<string>();
  for (const [key, value] of doc.getMap<unknown>(ARCHIVES)) {
    if (object(value)?.uuid === uuid) held.add(key);
  }
  return held;
}

function observed(doc: Y.Doc, id: Y.ID): string[] {
  const held = object(doc.getMap<unknown>(OBSERVED).get(itemKey(id)))?.archives;
  return Array.isArray(held) ? held.filter((key): key is string => typeof key === "string") : [];
}

function currentWriter(doc: Y.Doc, id: Y.ID): boolean {
  const start = doc.getMap<number>(WRITERS).get(String(id.client));
  return typeof start === "number" && Number.isSafeInteger(start) && start >= 0 && id.clock >= start;
}

/** Record the writer before its first entry, so provenance survives hub GC. */
function markWriter(doc: Y.Doc): void {
  // known limit: writer provenance retains one key per writing session; revisit when directory growth warrants compacting provenance.
  const writers = doc.getMap<number>(WRITERS);
  const client = String(doc.clientID);
  if (!writers.has(client)) writers.set(client, Y.getState(doc.store, doc.clientID));
}

function remember(doc: Y.Doc, id: Y.ID, uuid: string, held: string[]): void {
  if (held.length > 0) doc.getMap<Observed>(OBSERVED).set(itemKey(id), { uuid, archives: held });
}

/** Follow causal origins, never the concurrent items to the left in map order. */
function seenArchives(doc: Y.Doc, origin: Y.ID | null): string[] {
  let next = origin;
  while (next !== null) {
    // Merged erased writes retain only their first origin. Later clocks can
    // still have archive evidence of their own inside that causal chain.
    const held = observed(doc, next);
    if (held.length > 0 || currentWriter(doc, next)) return held;
    const item = Y.getItem(doc.store, next);
    for (let clock = next.clock - 1; clock >= item.id.clock; clock -= 1) {
      const id = Y.createID(next.client, clock);
      const inherited = observed(doc, id);
      if (inherited.length > 0 || currentWriter(doc, id)) return inherited;
    }
    next = item.origin;
  }
  return [];
}

/** Preserve the causal chain of a visible released tombstone before GC erases its values. */
function rememberReleasedArchive(doc: Y.Doc, item: Y.Item | undefined, uuid: string): void {
  if (item !== undefined && !currentWriter(doc, item.id) &&
    object(item.content.getContent().at(-1))?.deleted === true && observed(doc, item.id).length === 0) {
    const events = doc.getMap<Archive>(ARCHIVES);
    const held = seenArchives(doc, item.origin).filter(key => events.has(key));
    if (held.length === 0) return;
    let next: Y.ID | null = item.id;
    while (next !== null && !currentWriter(doc, next) && observed(doc, next).length === 0) {
      remember(doc, next, uuid, held);
      const ancestor = Y.getItem(doc.store, next);
      if (observed(doc, ancestor.id).length === 0) remember(doc, ancestor.id, uuid, held);
      next = ancestor.origin;
    }
  }
}

function releaseObservedArchives(doc: Y.Doc, item: Y.Item | undefined, held: Set<string>): void {
  const events = doc.getMap<Archive>(ARCHIVES);
  while (held.size > 0 && item !== undefined) {
    // Consecutive erased writes can merge; the final clock may be a Restore
    // even when an earlier clock was observed archived.
    const last = Y.createID(item.id.client, item.id.clock + item.length - 1);
    if (!currentWriter(doc, last) && observed(doc, last).length === 0) {
      const value = object(item.content.getContent().at(-1));
      // known limit: an erased released repair of an archived topic or memory counts as Restore; revisit when all copies preserve archive provenance.
      if (value === undefined || value.deleted !== true) {
        const origin = item.length === 1 ? item.origin : Y.createID(last.client, last.clock - 1);
        for (const key of seenArchives(doc, origin)) {
          events.delete(key);
          held.delete(key);
        }
      }
    }
    item = item.left ?? undefined;
  }
}

/** Shared whole-entry writer; only explicit lifecycle actions change the hold. */
export function writeDirectoryEntry(
  doc: Y.Doc, docs: Y.Map<unknown>, uuid: string, entry: object,
  action: "write" | "archive" | "restore" = "write",
): void {
  changedEntries(doc, docs);
  doc.transact(() => {
    const events = doc.getMap<Archive>(ARCHIVES);
    const held = archives(doc, uuid);
    const previous = docs._map.get(uuid);
    const value = object(docs.get(uuid));
    rememberReleasedArchive(doc, previous, uuid);
    // Once a current writer acts on an observed released archive, give that
    // archive the same causal evidence as a current archive.
    if (held.size === 0 && value?.deleted === true && previous !== undefined &&
      observed(doc, previous.id).length === 0) {
      const key = itemKey(previous.id);
      events.set(key, { uuid });
      held.add(key);
      remember(doc, previous.id, uuid, [key]);
    }
    markWriter(doc);
    docs.set(uuid, entry);
    const item = docs._map.get(uuid);
    if (item === undefined) return;
    if (action === "archive") {
      const key = itemKey(item.id);
      events.set(key, { uuid });
      held.add(key);
    }
    if (action === "restore") {
      for (const key of held.keys()) events.delete(key);
    } else {
      const inherited = value?.deleted === true && previous !== undefined ? observed(doc, previous.id) : [];
      remember(doc, item.id, uuid, [...new Set([...held.keys(), ...inherited])]);
    }
  });
}

/**
 * Project held archives into the protocol-8 entry read by released copies and
 * the hub. Call after logging incoming/replayed directory updates.
 */
export function reconcileDirectoryArchives(doc: Y.Doc, docs: Y.Map<unknown>, deleted: Set<string>): void {
  const events = doc.getMap<Archive>(ARCHIVES);
  const dirty = changedEntries(doc, docs);
  const uuids = [...dirty];
  dirty.clear();
  doc.transact(() => {
    for (const uuid of uuids) {
      if (deleted.has(uuid)) continue;
      const held = archives(doc, uuid);
      rememberReleasedArchive(doc, docs._map.get(uuid), uuid);
      releaseObservedArchives(doc, docs._map.get(uuid), held);
      const tail = docs._map.get(uuid);
      const raw = object(docs.get(uuid));
      if (held.size > 0 && raw?.deleted !== true) {
        // known limit: released writes can lift archives, and released archives can lose to unseen writes; revisit when all copies preserve archive provenance.
        if (tail !== undefined && !currentWriter(doc, tail.id) && !tail.deleted) {
          for (const key of held.keys()) events.delete(key);
          continue;
        }
        writeDirectoryEntry(doc, docs, uuid, { title: "", tags: [], ...raw, deleted: true });
      } else if (held.size === 0 && raw?.deleted === true && tail !== undefined && observed(doc, tail.id).length > 0) {
        const { deleted: _deleted, ...live } = raw;
        writeDirectoryEntry(doc, docs, uuid, live, "restore");
      }
    }
  });
}

/** Permanent deletion also retires content-free archive evidence. */
export function purgeDirectoryArchives(doc: Y.Doc, deleted: Set<string>): void {
  for (const name of [ARCHIVES, OBSERVED]) {
    const map = doc.getMap<unknown>(name);
    for (const [key, value] of map) {
      const uuid = object(value)?.uuid;
      if (typeof uuid === "string" && deleted.has(uuid)) map.delete(key);
    }
  }
}
