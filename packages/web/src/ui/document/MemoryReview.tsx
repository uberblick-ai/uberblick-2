import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { ReactElement } from "react";
import * as Y from "yjs";
import { appendBlock, diffWords, getBlocksFragment, getMeta, initDoc, memoryContent, memoryReviewChanged, memoryReviewState, serializeMemoryContent } from "@uberblick/schema";
import type { MemoryContent, MemorySource } from "@uberblick/schema";
import type { RoomConnection } from "../../collab/rooms.js";
import { memoryContentVersion, memoryReviewFailure, reviewMemory } from "../../collab/review-memory.js";
import { createRevisionInline } from "../../editor/revision-view.js";
import type { DocLinkContext } from "../../editor/doc-links.js";
import { handleDocLinkClick } from "./doc-link-click.js";
import { Button } from "../shadcn/button.js";
import { formatTimestamp, useTimestampClock } from "../timestamps.js";
import { MEMORY_REVIEW_LABELS } from "./memory-review-state.js";

function TraceSource({ source }: { source: MemorySource }): ReactElement {
  return <>{source.reference !== undefined && <a className="underline" href={`https://github.com/${source.reference.replace("#", "/issues/")}`}>{source.reference}</a>}
    {source.run !== undefined && <>{source.reference !== undefined && " · "}Run <code>{source.run}</code></>}</>;
}

function ChangedField({ label, before, after }: { label: string; before: string; after: string }): ReactElement | null {
  if (before === after) return null;
  let offset = 0;
  return <div className="min-w-0"><dt className="font-medium">{label}</dt><dd className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
    {diffWords(before, after).map(span => {
      const key = `${span.kind}:${offset}`;
      offset += span.text.length;
      return span.kind === "added" ? <mark key={key} data-revision-change="added">{span.text}</mark>
        : span.kind === "removed" ? <s key={key} data-revision-change="removed">{span.text}</s> : <span key={key}>{span.text}</span>;
    })}
  </dd></div>;
}

function comparedDocument(content: MemoryContent): Y.Doc {
  const document = new Y.Doc();
  initDoc(document, { uuid: content.uuid, title: content.title });
  for (const { block, inline } of content.blocks) {
    appendBlock(document, { ...block, inline });
    const element = getBlocksFragment(document).get(getBlocksFragment(document).length - 1);
    if (element instanceof Y.XmlElement) element.setAttribute("id", block.id);
  }
  return document;
}

function BodyChanges({ before, after, docLinks }: { before: MemoryContent; after: MemoryContent; docLinks: DocLinkContext | null }): ReactElement {
  const host = useRef<HTMLDivElement | null>(null);
  const beforeSerialized = serializeMemoryContent(before);
  const afterSerialized = serializeMemoryContent(after);
  useEffect(() => {
    if (host.current === null) return;
    const previous = comparedDocument(JSON.parse(beforeSerialized) as MemoryContent);
    const current = comparedDocument(JSON.parse(afterSerialized) as MemoryContent);
    const rendered = createRevisionInline({ element: host.current, before: previous, after: current,
      docLinks, ariaLabel: "Memory text changes since review", folding: { collapse: true, expanded: new Set() } });
    const activate = (event: MouseEvent): void => { handleDocLinkClick(event, docLinks); };
    rendered.editor.view.dom.addEventListener("click", activate);
    return () => {
      rendered.editor.view.dom.removeEventListener("click", activate);
      rendered.destroy(); previous.destroy(); current.destroy();
    };
  }, [beforeSerialized, afterSerialized, docLinks]);
  return <div className="ub-editor-frame ub-revision-view ub-revision-inline ub-revision-comparison"><div className="ub-editor" ref={host} /></div>;
}

function MemoryChanges({ before, after, docLinks }: { before: MemoryContent; after: MemoryContent; docLinks: DocLinkContext | null }): ReactElement {
  return <div className="ub-memory-changes mt-3">
    <p className="mb-2 font-medium">Changes since review</p>
    <dl className="grid gap-3">
      <ChangedField label="Title" before={before.title} after={after.title} />
      <ChangedField label="Description" before={before.description ?? ""} after={after.description ?? ""} />
      {(["agent", "repository", "runtime", "os", "session"] as const).map(field => <ChangedField key={field}
        label={`Scope: ${field}`} before={before[field] ?? "All"} after={after[field] ?? "All"} />)}
    </dl>
    {JSON.stringify(before.blocks) !== JSON.stringify(after.blocks) && <div className="mt-3"><p className="font-medium">Text</p><BodyChanges before={before} after={after} docLinks={docLinks} /></div>}
  </div>;
}

/** A person's review never changes which memories agents receive. */
export function MemoryReview({ connection, directory, displayName, archived, docLinks = null }: {
  connection: RoomConnection;
  directory: RoomConnection | null;
  displayName: string;
  archived: boolean;
  docLinks?: DocLinkContext | null;
}): ReactElement | null {
  const [, refresh] = useReducer((version: number) => version + 1, 0);
  const [verified, setVerified] = useState<{ serialized: string; version: string } | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const pending = useRef(false);
  const mounted = useRef(true);
  const clock = useTimestampClock();
  useEffect(() => {
    mounted.current = true;
    connection.ydoc.on("update", refresh);
    directory?.ydoc.on("update", refresh);
    const stop = connection.onStatusChange(refresh);
    const stopDirectory = directory?.onStatusChange(refresh);
    return () => {
      mounted.current = false;
      connection.ydoc.off("update", refresh);
      directory?.ydoc.off("update", refresh);
      stop(); stopDirectory?.();
    };
  }, [connection, directory]);
  const meta = getMeta(connection.ydoc);
  const serialized = serializeMemoryContent(memoryContent(connection.ydoc));
  const content = useMemo(() => JSON.parse(serialized) as MemoryContent, [serialized]);
  useEffect(() => {
    if (meta.kind !== "memory") return;
    let active = true;
    void memoryContentVersion(content).then(version => {
      if (active) setVerified({ serialized, version });
    }).catch(() => { if (active) setVerified(null); });
    return () => { active = false; };
  }, [content, serialized, meta.kind]);
  if (meta.kind !== "memory") return null;
  const review = meta.memoryReview;
  const state = memoryReviewState({ ...(review === undefined ? {} : { memoryReview: review }), memoryReviewChanged: memoryReviewChanged(content, review) }, Math.max(clock, Date.now()));
  const reviewedAt = review === undefined ? null : formatTimestamp(review.reviewedAt, clock);
  const version = verified?.serialized === serialized ? verified.version : null;
  const source = version !== null && meta.memorySourceVersion === version ? meta.memorySource : undefined;
  const confirmation = version !== null && meta.memoryConfirmation?.version === version ? meta.memoryConfirmation : undefined;
  const confirmedAt = confirmation === undefined ? null : formatTimestamp(confirmation.confirmedAt, clock);
  const unavailable = archived ? "Restore this memory before marking it reviewed." : memoryReviewFailure({ connection, directory }, displayName);
  return <section aria-label="Memory review" className="ub-memory-review mb-5 min-w-0 ub-type-small text-muted-foreground">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="ub-memory-review-state font-medium text-foreground">{MEMORY_REVIEW_LABELS[state]}</span>
      {!archived && <Button variant="tool" type="button" disabled={reviewing || unavailable !== null} onClick={() => {
        if (pending.current) return;
        pending.current = true; setReviewing(true); setFailure(null);
        void reviewMemory({ connection, directory }, displayName, content).then(result => {
          if (mounted.current && !result.ok) setFailure(result.message);
        }).catch(() => { if (mounted.current) setFailure("Couldn't record the review. Try again."); }).finally(() => {
          pending.current = false; if (mounted.current) setReviewing(false);
        });
      }}>{reviewing ? "Recording review…" : "Mark reviewed"}</Button>}
    </div>
    {review !== undefined && <p className="mt-1">Reviewed by {review.reviewedBy}{reviewedAt !== null && <> · <time dateTime={reviewedAt.dateTime} title={reviewedAt.title}>{reviewedAt.label}</time></>} · Web app</p>}
    {!archived && unavailable !== null && <p className="mt-1">{unavailable}</p>}
    {failure !== null && <p role="alert" className="mt-1 text-destructive">{failure}</p>}
    {source !== undefined && <p className="mt-2">Content source: <TraceSource source={source} /></p>}
    {confirmation !== undefined && confirmedAt !== null && <p className="mt-1">Last confirmed <time dateTime={confirmedAt.dateTime} title={confirmedAt.title}>{confirmedAt.label}</time>
      {confirmation.source !== undefined && <> · <TraceSource source={confirmation.source} /></>}</p>}
    {state === "changed-since-review" && review !== undefined && <MemoryChanges before={review.content} after={content} docLinks={docLinks} />}
  </section>;
}
