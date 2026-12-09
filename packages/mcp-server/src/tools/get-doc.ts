import { docRev, getDirectoryEntry, getMeta, isDirectoryEntryArchived, listAnnotations, memoryContent, memoryReviewChanged, memoryReviewState, readDecisions, resolveAnnotationAnchors, resolveDecisionTopics, summarizeDocData } from "@uberblick/schema";
import { strictInput } from "../inputs.js";
import { isoTimestamp } from "../timestamps.js";
import { uuidArg } from "./schemas.js";
import { READ, operation } from "./operation.js";
import { memoryTraceJson, memoryValue } from "./memory.js";

export const inputSchema = strictInput({ uuid: uuidArg });

export const getDocOperation = operation(READ, inputSchema, (context, { uuid }, _request) => {
  const { replicas, requireDoc, decisionAuthorityJson, documentTags, topicRow, directoryRowJson, decisionReadJson, blocksJson, annotationJson } = context;

  const replica = requireDoc(uuid);
  // `governs` stays stored for released clients; `related` names every page.
  const {
    governs: _governs,
    memorySource, memorySourceVersion, memoryConfirmation, memoryArchiveSource, memoryReview,
    ...meta
  } = getMeta(replica.doc, replica.id);
  const collections = summarizeDocData(replica.doc);
  const directory = replicas.directory().doc;
  const createdAt = isoTimestamp(getDirectoryEntry(directory, uuid)?.createdAt);
  const related = readDecisions(replica.doc, directory, replica.id);
  const relatedTopics = new Set(related.map(topic => topic.topic));
  const backlinks = meta.kind === "decision" ? new Set<string>() :
    new Set(replicas.store.backlinks(uuid).map(entry => entry.uuid));
  const linked = meta.kind === "decision" ? [] : resolveDecisionTopics(directory).filter(topic =>
    !topic.archived && !relatedTopics.has(topic.topic) && topic.records.some(record => backlinks.has(record.uuid)));
  const anchors = resolveAnnotationAnchors(replica.doc);
  const memory = meta.kind === "memory" ? memoryValue(replica.doc, uuid) : null;
  const result = {
    ...meta,
    ...(createdAt === undefined ? {} : { createdAt }),
    rev: docRev(replica.doc),
    ...(memory === null ? {} : {
      version: memory.version, text: memory.text,
      reviewState: memoryReviewState({ memoryReview, memoryReviewChanged: memoryReviewChanged(memoryContent(replica.doc, uuid), memoryReview) }),
      ...(memoryReview === undefined ? {} : { review: {
        reviewedBy: memoryReview.reviewedBy,
        reviewedAt: isoTimestamp(memoryReview.reviewedAt),
        reviewedWhere: memoryReview.reviewedWhere,
        version: memoryReview.version,
      } }),
      ...memoryTraceJson({ memorySource, memorySourceVersion, memoryConfirmation }, memory.version),
      ...(memoryArchiveSource !== undefined && isDirectoryEntryArchived(directory, uuid) ? { archiveSource: memoryArchiveSource } : {}),
    }),
    ...decisionAuthorityJson(replica),
    tags: documentTags(replica),
    room: replica.room,
    decisions: [
      ...related.map(topic => ({ ...directoryRowJson(topicRow(topic)), relation: "related" })),
      ...linked.map(topic => ({ ...directoryRowJson(topicRow(topic)), relation: "linked" })),
    ],
    ...(meta.kind === "decision" ? decisionReadJson(uuid) : {}),
    blocks: blocksJson(replica),
    annotations: listAnnotations(replica.doc).map((annotation) =>
      annotationJson(replica, annotation, anchors),
    ),
    ...(collections === null ? {} : { data: { collections, readWith: "get_data" } }),
  };
  return result;
});
