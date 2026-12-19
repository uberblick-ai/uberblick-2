/**
 * The editor pane: title, sync status, presence, and the bound editor — or the
 * loud read-only fallback when the palette gate is closed.
 */

import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import {
  getAnnotation,
  getBlocksFragment,
  getDirectoryEntry,
  getMeta,
  isDirectoryEntryArchived,
  isExternalHref,
  MAX_TLDR_LENGTH,
  parseRoom,
  setTldr,
  setTldrOptOut,
  setTitle,
} from "@uberblick/schema";
import type { Editor } from "@tiptap/core";
import type { CodeCheck } from "@uberblick/schema";
import { DocumentTitle } from "./DocumentTitle.js";
import { bindGuardedEditor } from "../../editor/guarded-binding.js";
import { DECISION_ANSWER_MENU_ENTRIES } from "../../editor/block-menu.js";
import { docLinkFromTarget } from "../../editor/doc-links.js";
import type { DocLinkContext } from "../../editor/doc-links.js";
import { linkAnchorFromTarget } from "../../editor/external-links.js";
import { describeForeignBlocks, hasPageFallback } from "../../editor/palette.js";
import type { LinkConflict } from "../../editor/palette.js";
import { repairLinkConflict } from "../../editor/link-repair.js";
import { writeDocument } from "../../collab/document-write.js";
import type { LinkSurvivor } from "../../editor/link-repair.js";
import type { HubEndpoint } from "../../config.js";
import type { RoomConnection } from "../../collab/rooms.js";
import type { NotSharedReason } from "../../shell/document-search.js";
import { toast } from "sonner";
import { writeToClipboard } from "../../editor/source-chrome.js";
import { revealFoldedTarget } from "../../editor/toggle-headings.js";
import { rawSyncState, useCalmSyncState } from "../status/calm.js";
import { statusReading } from "../status/status-reading.js";
import { documentSyncFacts } from "../status/sync-facts.js";
import { bindSyncAttributes } from "../status/sync-state.js";
import { formatTimestamp, useTimestampClock } from "../timestamps.js";
import { handleDocLinkClick } from "./doc-link-click.js";
import { BlockMenu } from "../editor-controls/BlockMenu.js";
import { CodeLanguageControl } from "../editor-controls/CodeLanguageControl.js";
import { CalloutControl } from "../editor-controls/CalloutControl.js";
import { CardButtonControls } from "../editor-controls/CardButtonControls.js";
import { TableControls } from "../editor-controls/TableControls.js";
import { MentionMenu } from "../editor-controls/MentionMenu.js";
import { useWorkspaceMembers } from "../workspace-members.js";
import { useGitHubItemStates } from "../github-item-states.js";
import { setEditorMembers } from "../../editor/person-mentions.js";
import { EmojiMenu } from "../editor-controls/EmojiMenu.js";
import { FootnoteMenu } from "../editor-controls/FootnoteMenu.js";
import {
  readRoomMeta,
  useDocMeta,
  useDocRev,
  useForeignBlocks,
  useLinkConflicts,
  useRawBlocks,
  useRoomStatus,
} from "../hooks.js";
import type { RemotePresence } from "../status/doc-chrome.js";
import { CommentComposer } from "../comments/CommentComposer.js";
import { PeerCluster } from "../status/PeerCluster.js";
import { SyncDot } from "../status/SyncDot.js";
import { CodeCheckTrigger } from "../status/CodeCheckTrigger.js";
import { useDocumentSyncActivity } from "../status/document-sync-activity.js";
import { DocMetaLine } from "./DocChrome.js";
import { MemoryReview } from "./MemoryReview.js";
import type { DocumentActionProps } from "./DocChrome.js";
import { threadIdFromActivation, threadIdFromTarget } from "../comments/threads.js";
import type { SelectThread, ThreadView } from "../comments/threads.js";
import { Button } from "../shadcn/button.js";
import { PaneSidebarToggle } from "../shell/PaneSidebarToggle.js";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "../shadcn/alert-dialog.js";

/** Read the document itself, including before its React subscription answers. */
function isDecision(connection: RoomConnection): boolean {
  return getMeta(connection.ydoc).kind === "decision";
}

/**
 * Read live room state, never a render snapshot: the room can become a
 * decision or lose writability before React renders the change.
 */
function canWriteContent(connection: RoomConnection, contentReadOnly: boolean): boolean {
  return !contentReadOnly && !isDecision(connection) && connection.status.writable;
}

/** The room and directory must agree on the open record before authoring. */
export function canEditAnswer(connection: RoomConnection, directory: RoomConnection | null, readOnly: boolean, decisionView: boolean): boolean {
  if (readOnly || !connection.status.writable) return false;
  if (directory !== null && isDirectoryEntryArchived(directory.ydoc, parseRoom(connection.room).uuid)) return false;
  const meta = getMeta(connection.ydoc);
  if (meta.kind !== "decision") return !decisionView;
  if (directory === null || !directory.status.writable || !directory.status.synced || !connection.status.synced) return false;
  const uuid = parseRoom(connection.room).uuid;
  const record = getDirectoryEntry(directory.ydoc, uuid);
  return meta.uuid === uuid && meta.status === "open" && record?.kind === "decision" && record.status === "open" &&
    (meta.topic ?? uuid) === (record.topic ?? uuid) && !isDirectoryEntryArchived(directory.ydoc, uuid);
}

/** Keep binding callbacks stable while reading the latest committed props. */
function useContentPermissions(connection: RoomConnection, directoryConnection: RoomConnection | null,
  readOnly: boolean, decisionView: boolean, canCleanupTags: (() => boolean) | undefined) {
  const permissions = useRef({ connection, directoryConnection, readOnly, decisionView, canCleanupTags });
  useLayoutEffect(() => {
    permissions.current = { connection, directoryConnection, readOnly, decisionView, canCleanupTags };
  }, [connection, directoryConnection, readOnly, decisionView, canCleanupTags]);
  const canEdit = useCallback(() => {
    const live = permissions.current;
    return live.connection === connection && live.directoryConnection === directoryConnection &&
      canEditAnswer(connection, directoryConnection, live.readOnly, live.decisionView);
  }, [connection, directoryConnection]);
  const canCleanup = useCallback(() => permissions.current.canCleanupTags?.() !== false, []);
  return { canEdit, canCleanup };
}

/**
 * Use one pane frame for every unresolved route so loading changes words
 * without moving the document column.
 */
export function PaneNotice({
  children,
  documentLayout = false,
}: {
  children: ReactNode;
  /** Keep document-route loading states at the document's eventual origin. */
  documentLayout?: boolean;
}): ReactElement {
  return (
    <section className={`ub-pane${documentLayout ? " ub-page-pane ub-document-pane" : ""}`}>
      <div className="ub-column">
        <div className="ub-pane-first-row ub-pane-notice-row"><PaneSidebarToggle /></div>
        {children}
      </div>
    </section>
  );
}

/**
 * Archived content stays rendered, scrollable and copyable. Lifecycle actions
 * write the directory; title, editor and comments remain read-only.
 */
function ArchivedBanner({
  actions: { onRestore = null, onDelete = null, focusRestore = false, onRestoreFocused },
  title,
  decision,
  topicArchived,
  recordSummary,
}: {
  actions: DocumentActionProps;
  title: string;
  decision: boolean;
  topicArchived: boolean;
  recordSummary: ReactNode;
}): ReactElement {
  const restore = useRef<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    if (!focusRestore) return;
    restore.current?.focus();
    onRestoreFocused?.();
  }, [focusRestore, onRestoreFocused]);
  const deleteActions = !decision ? [{
    label: "Delete…", action: "Delete", title: `Delete “${title}”?`, scope: "document" as const,
    description: "It will be gone for everyone, with its comments and history. Links to it will show it was deleted. This can't be undone.",
    summary: null,
  }] : !topicArchived ? [] : [
    ...(recordSummary == null ? [] : [{
      label: "Delete decision record…", action: "Delete decision record", title: `Delete decision record from “${title}”?`, scope: "record" as const,
      description: "Only this record will be deleted for everyone, with its comments and history. The topic and its other records stay. Links to this record will show it was deleted. This can't be undone.",
      summary: recordSummary,
    }]),
    {
      label: "Delete topic…", action: "Delete topic", title: `Delete topic “${title}”?`, scope: "topic" as const,
      description: "The topic and all its records will be deleted for everyone, with their comments and history. Links to them will show they were deleted. This can't be undone.",
      summary: null,
    },
  ];
  return (
    <div className="ub-archived-banner mb-3 flex flex-wrap items-center gap-2 rounded-(--radius) border border-(--border) bg-(--archived-background) px-3 py-[0.6rem] text-(--foreground)">
      <svg aria-hidden="true" className="size-4 shrink-0 text-(--archived-icon)" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 9h16v11H4zM3 4h18v5H3zM10 13h4" />
      </svg>
      <span><strong className="font-medium">Archived.</strong> Read-only and hidden from the document list.</span>
      <Button
        ref={restore}
        type="button"
        variant="secondary"
        size="sm"
        className="ml-auto"
        disabled={onRestore === null}
        onClick={() => onRestore?.()}
      >
        {onRestore === null ? "Restore unavailable" : "Restore"}
      </Button>
      {deleteActions.map((deletion) => (
        <AlertDialog key={deletion.label}>
          <AlertDialogTrigger asChild>
            <Button variant="plain" size="custom"
              type="button"
              className="min-h-6 min-w-6 rounded-(--radius-sm) bg-transparent px-2 py-1 ub-type-ui text-(--destructive-ink) disabled:opacity-50"
              disabled={onDelete === null}
              aria-describedby={onDelete === null ? "ub-delete-unavailable" : undefined}
            >{deletion.label}</Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>{deletion.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {deletion.summary != null && <span className="mb-2 block">{deletion.summary}</span>}
              {onDelete === null
                ? "Delete is unavailable while the directory is not ready to write. Nothing has been deleted."
                : deletion.description}
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={onDelete === null}
                onClick={(event) => {
                  if (onDelete === null) {
                    event.preventDefault();
                    return;
                  }
                  onDelete(deletion.scope);
                }}
              >{deletion.action}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ))}
      {onRestore === null && (
        <span className="ub-restore-unavailable basis-full ub-type-small">
          Restore is unavailable while the directory is not ready to write.
        </span>
      )}
      {deleteActions.length > 0 && onDelete === null && (
        <span id="ub-delete-unavailable" className="basis-full ub-type-small">
          Delete is unavailable while the directory is not ready to write.
        </span>
      )}
    </div>
  );
}

/** The person-facing summary and its one in-place write surface. */
function TldrCallout({
  connection,
  catalogConnection,
  canCleanupTags,
  tldr,
  editing,
  archived,
  decision,
  writable,
  onEditingChange,
}: {
  connection: RoomConnection;
  catalogConnection: RoomConnection | null;
  canCleanupTags: (() => boolean) | undefined;
  tldr: string | null;
  editing: boolean;
  archived: boolean;
  decision: boolean;
  writable: boolean;
  onEditingChange: (editing: boolean) => void;
}): ReactElement | null {
  const [draft, setDraft] = useState(tldr ?? "");
  const initialDraft = useRef(tldr ?? "");
  const input = useRef<HTMLTextAreaElement | null>(null);
  const readOnly = archived || decision || !writable;
  const value = draft.trim();
  const tooLong = value.length > MAX_TLDR_LENGTH;
  const error = tooLong
    ? `A TL;DR is at most ${MAX_TLDR_LENGTH} characters.`
    : null;

  useEffect(() => {
    if (!editing) {
      setDraft(tldr ?? "");
      initialDraft.current = tldr ?? "";
    }
  }, [editing, tldr]);

  useEffect(() => {
    if (!editing || readOnly) return;
    // The document menu suppresses its usual trigger-focus restoration for
    // this action; focus the field after React mounts it outside that portal.
    const timer = setTimeout(() => input.current?.focus(), 0);
    return () => clearTimeout(timer);
  }, [editing, readOnly]);

  if (!editing && tldr === null) return null;

  const write = (next: string | null): void => {
    // `readOnly` describes the committed render; the live connection and the
    // tombstone guard the write itself, as the title field does below.
    if (!canWriteContent(connection, archived)) return;
    writeDocument(connection.ydoc, catalogConnection?.ydoc ?? null, () => setTldr(connection.ydoc, next), undefined, canCleanupTags);
    onEditingChange(false);
  };

  return (
    <section className="ub-tldr" aria-labelledby="ub-tldr-title">
      <h2 id="ub-tldr-title">TL;DR</h2>
      <div className="ub-tldr-body">
        {editing && !decision ? (
          <form
            className="ub-tldr-form"
            aria-label={`${tldr === null ? "Add" : "Edit"} TL;DR`}
            onSubmit={(event) => {
              event.preventDefault();
              if (value.length === 0 || tooLong) return;
              write(value);
            }}
            onBlur={(event) => {
              // Moving to Save, Cancel or Clear stays inside the editor.
              if (event.currentTarget.contains(event.relatedTarget)) return;
              if (draft === initialDraft.current) onEditingChange(false);
            }}
            onMouseDownCapture={(event) => {
              // Safari blurs the field without focusing a clicked button.
              // Keep the caret until its action runs, as typing shortcuts do.
              if (event.target instanceof HTMLButtonElement) event.preventDefault();
            }}
          >
            <label htmlFor="ub-tldr-input">
              Write one or two plain-English sentences that help a reader
              understand this document.
            </label>
            <textarea
              ref={input}
              id="ub-tldr-input"
              value={draft}
              readOnly={readOnly}
              aria-invalid={error === null ? undefined : true}
              aria-describedby={
                error === null
                  ? "ub-tldr-count"
                  : "ub-tldr-count ub-tldr-error"
              }
              onChange={(event) => {
                setDraft(event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  onEditingChange(false);
                }
              }}
            />
            <div className="ub-tldr-form-meta">
              <span id="ub-tldr-count">
                {value.length} / {MAX_TLDR_LENGTH} characters
              </span>
              {readOnly && (
                <span>
                  {archived ? "Restore to edit." : "Editing unavailable."}
                </span>
              )}
            </div>
            {error !== null && (
              <p className="ub-tldr-error" id="ub-tldr-error" role="alert">
                {error}
              </p>
            )}
            <div className="ub-tldr-actions">
              {tldr !== null && (
                <Button variant="tool" size="custom"
                  type="button"
                  disabled={readOnly}
                  onClick={() => write(null)}
                >
                  Clear
                </Button>
              )}
              <Button variant="tool" size="custom"
                type="button"
                onClick={() => onEditingChange(false)}
              >
                Cancel
              </Button>
              <Button variant="tool" size="custom"
                type="submit"
                data-emphasis="true"
                disabled={readOnly || value.length === 0}
              >
                Save
              </Button>
            </div>
          </form>
        ) : (
          <p>
            {readOnly ? tldr : (
              <Button variant="plain" size="custom"
                type="button"
                className="block w-full border-0 p-0 bg-transparent text-left [font:inherit] [color:inherit] cursor-text"
                aria-label={`Edit TL;DR: ${tldr}`}
                onClick={() => {
                  if (!canWriteContent(connection, archived)) return;
                  onEditingChange(true);
                }}
              >
                {tldr}
              </Button>
            )}
          </p>
        )}
      </div>
    </section>
  );
}

/** The document-local sync reading, shared by waiting and hydrated headers. */
export interface DocumentSyncReading {
  /** The hub this reading describes, null while configuration is resolving. */
  endpoint?: HubEndpoint | null;
  /** `ub open`'s upstream reading; undefined when this page talks to a hub. */
  hubAcked?: boolean | null | undefined;
  rawHubAcked?: boolean | null | undefined;
  sampledAt?: number | null | undefined;
  notSharedReason?: NotSharedReason | null;
  /** Compose the reading as a trigger within the shell's sync Popover. */
  syncDetails?: boolean;
}

const OFFLINE_NOTE = "Offline. Changes are saved on this device.";

function saveProblemDetail(detail: string | null, writable: boolean, localWorkspace: boolean): string | null {
  if (localWorkspace) return detail !== null || !writable ? "Changes are not saved." : null;
  return detail ?? (!writable ? "Changes are not saved." : null);
}

/** The quiet edit row retains explicit refusals and truthful durability warnings. */
export function StatusLine({
  connection,
  presence,
  lastUpdated,
  syncReading: {
    endpoint = null,
    hubAcked,
    rawHubAcked,
    sampledAt,
    notSharedReason = null,
    syncDetails = false,
  } = {},
  onActivatePresence,
  documentLayout = false,
  statusLink,
  revision = null,
  codeChecks = [],
  historyNav = null,
}: {
  connection: RoomConnection;
  /**
   * Reuse the shell title roster, including agents with retained named
   * cursors. A second subscription would repeat awareness and fragment work
   * on every keystroke.
   */
  presence: readonly RemotePresence[];
  /** The selected directory stub's edit-freshness hint, not a sync state. */
  lastUpdated?: number | undefined;
  syncReading?: DocumentSyncReading;
  /** Reveal one currently resolvable remote caret without following it. */
  onActivatePresence?: ((session: RemotePresence) => void) | undefined;
  /** Reserve the capped presence width beside hydrated prose. */
  documentLayout?: boolean;
  statusLink?: ReactNode;
  revision?: string | null;
  codeChecks?: readonly CodeCheck[] | undefined;
  /** History entry beside the revision chip: step back, or name this state. */
  historyNav?: ReactNode;
}): ReactElement {
  const status = useRoomStatus(connection);
  const served = hubAcked !== undefined;
  const syncAttributes = useCallback((element: HTMLDivElement | null) => {
    if (element !== null) return bindSyncAttributes(element, connection, served);
  }, [connection, served]);
  const raw = rawSyncState(status);
  const state = useCalmSyncState(raw, connection);
  const reading = statusReading(status, state ?? raw);
  const localWorkspace = endpoint?.url === "local";
  const facts = documentSyncFacts(status, state, reading, hubAcked, notSharedReason, localWorkspace);
  // Show this room's presence independently of its blank settle-state word.
  // App room pairing excludes the directory roster.
  const peerStrip = (
    <PeerCluster presence={presence} onActivate={onActivatePresence} reserveSpace={documentLayout} />
  );
  const blank = facts.primary === null;
  const saveProblem = blank ? null : saveProblemDetail(reading.detail, status.writable, localWorkspace);
  // A retained serving cause is not a hub claim while its acknowledgement is
  // unknown. Publish only the condition the compact facts actually name.
  const hubProblem = facts.hub === "not shared with hub" ? facts.hubDetail : null;
  useEffect(() => {
    const saveKey = `document-status:${connection.room}:save`;
    if (saveProblem === null) toast.dismiss(saveKey);
    else toast.error(saveProblem, { id: saveKey });
  }, [connection, saveProblem]);
  useEffect(() => {
    const hubKey = `document-status:${connection.room}:hub`;
    if (hubProblem === null) toast.dismiss(hubKey);
    else toast.warning(hubProblem, { id: hubKey });
  }, [connection, hubProblem]);
  // Cause changes update the same notice; only leaving this source ends its
  // ownership. RoutePane mounts either the waiting or hydrated header.
  useEffect(() => {
    const saveKey = `document-status:${connection.room}:save`;
    const hubKey = `document-status:${connection.room}:hub`;
    return () => {
      toast.dismiss(saveKey);
      toast.dismiss(hubKey);
    };
  }, [connection]);
  const activity = useDocumentSyncActivity(connection, hubAcked, rawHubAcked, sampledAt);
  const hasHub = endpoint !== null && endpoint.url !== "local";
  const refusal = localWorkspace ? null : reading.detail !== null ? reading.word : hubProblem !== null ? "not shared with hub" : null;
  const unsaved = !blank && (localWorkspace ? reading.detail !== null || !status.writable : reading.detail === null && !status.writable);
  const offline = hasHub && facts.twoFact && state === "synced" && hubAcked === false && refusal === null;
  const confirmed = hasHub && raw === "synced" && status.writable && refusal === null && notSharedReason === null && activity.confirmed;
  const now = useTimestampClock();
  const formattedUpdatedAt =
    lastUpdated === undefined ? null : formatTimestamp(lastUpdated, now);
  const updatedReading =
    formattedUpdatedAt === null ? null : (
      <span className="ub-last-updated">
        {localWorkspace && "Local-only · "}
        Edited{" "}
        <time
          dateTime={formattedUpdatedAt.dateTime}
          title={formattedUpdatedAt.title}
        >
          {formattedUpdatedAt.label}
        </time>
      </span>
    );
  const codeNote = codeChecks.some((check) => check.result === "drift")
    ? "Differs from code"
    : null;

  // Refusals retain their compact word; recovery stays in notices and details.
  return (
    <div ref={syncAttributes} data-sync-room={connection.room} className="ub-status min-w-0 ub-type-small text-[var(--muted-foreground)] py-[0.35rem] border-b border-[var(--border)] mb-3">
      <div className="ub-status-row">
        {hasHub && <SyncDot key={connection.room} offline={offline} error={refusal !== null || unsaved} confirmed={confirmed}
          lastConfirmedAt={activity.lastConfirmedAt} pulse={activity.pulse} syncDetails={syncDetails}
          codeChecks={isDecision(connection) ? [] : codeChecks} />}
        <div className="ub-status-left">
          {localWorkspace && updatedReading === null && <span className="ub-local-only">Local-only</span>}
          {updatedReading}
          {localWorkspace && syncDetails && !isDecision(connection) && codeChecks.length > 0 && <CodeCheckTrigger codeChecks={codeChecks} />}
          {codeNote !== null && <>
            {updatedReading !== null && <span className="ub-status-separator" aria-hidden="true"> · </span>}
            <span className="ub-code-check-note text-(--status-warning-ink)">{codeNote}</span>
          </>}
          {refusal !== null && <span className="ub-status-word">{refusal}</span>}
          {unsaved && <span className="ub-not-saved">not saved</span>}
          {offline && <span className="ub-status-offline" title={OFFLINE_NOTE}>{OFFLINE_NOTE}</span>}
          {Boolean(statusLink) && (localWorkspace || updatedReading !== null || codeNote !== null || refusal !== null || unsaved || offline) &&
            <span className="ub-status-separator" aria-hidden="true"> · </span>}
          {statusLink}
        </div>
        {/*
            * Use bounded circles so roster changes leave status geometry still;
            * readPresence supplies names and resolved caret locations for hover.
         */}
        {reading.detail === null && peerStrip}
        {historyNav}
        {revision !== null && <Button variant="plain" size="custom" type="button" className="ub-doc-rev shrink-0 rounded-(--radius-sm) border-0 bg-transparent px-0 py-1 [font:inherit] text-inherit whitespace-nowrap hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2" aria-label={`Copy revision ${revision}: rev ${revision.slice(0, 8)}`} title={`Copy revision ${revision}`}
          onClick={() => { void writeToClipboard(revision).then((ok) => toast[ok ? "success" : "error"](ok ? "Revision copied" : "Couldn't copy the revision. Try again in a browser with clipboard access.", { id: "clipboard" })); }}>
          rev <span className="ub-doc-id">{revision.slice(0, 8)}</span>
        </Button>}
      </div>
    </div>
  );
}

/**
 * Repair link conflicts per range, naming both competing targets and falling
 * back to a document UUID. Rendering never repairs anything; only a
 * deliberate pick removes the competing mark. Separate ranges may need
 * different answers.
 */
function LinkConflictRepair({
  connection,
  catalogConnection,
  canCleanupTags,
  contentReadOnly,
  writable,
  docLinks,
}: {
  connection: RoomConnection;
  catalogConnection: RoomConnection | null;
  canCleanupTags: (() => boolean) | undefined;
  contentReadOnly: boolean;
  writable: boolean;
  docLinks: DocLinkContext | null;
}): ReactElement | null {
  const { conflicts, refresh } = useLinkConflicts(connection);
  const repair = (conflict: LinkConflict, keep: LinkSurvivor): void => {
    // Guard the write too: the room can become a decision before React observes it.
    if (!canWriteContent(connection, contentReadOnly)) return;
    writeDocument(connection.ydoc, catalogConnection?.ydoc ?? null, () => repairLinkConflict(conflict, keep), undefined, canCleanupTags);
    // Unconditional: a repair changes the list, and a refusal means live state
    // has already moved on without this render hearing about it yet.
    refresh();
  };
  // Restoring an archive never permits edits to decision content.
  if (contentReadOnly || !writable || conflicts.length === 0) return null;
  const name = (docId: string): string => docLinks?.lookup(docId).title ?? docId;
  return (
    <div className="ub-link-repair">
      <p>
        One range, two links. Keep one of each pair — the other mark is cleared
        from that range, and nothing else in the block changes.
      </p>
      <ul>
        {conflicts.map((conflict) => (
          <li
            key={`${conflict.index}:${conflict.cell?.row ?? "prose"}:${conflict.cell?.column ?? ""}:${conflict.textIndex}:${conflict.start}:${conflict.end}`}
          >
            <q>{conflict.label}</q>
            <Button variant="tool" size="custom" className="text-left [overflow-wrap:anywhere]"
              type="button"
              onClick={() => repair(conflict, "docLink")}
            >
              Keep the document: {name(conflict.docId)}
            </Button>
            <Button variant="tool" size="custom" className="text-left [overflow-wrap:anywhere]"
              type="button"
              onClick={() => repair(conflict, "link")}
            >
              Keep the link: {conflict.href}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Stray roots and conflicting links require the page-level reader. Preserve
 * them until an explicit link repair or a newer client makes binding safe.
 */
function ForeignFallback({
  connection,
  catalogConnection,
  canCleanupTags,
  summary,
  contentReadOnly,
  writable,
  docLinks,
}: {
  connection: RoomConnection;
  catalogConnection: RoomConnection | null;
  canCleanupTags: (() => boolean) | undefined;
  summary: string;
  contentReadOnly: boolean;
  writable: boolean;
  docLinks: DocLinkContext | null;
}): ReactElement {
  const blocks = useRawBlocks(connection);
  return (
    <div className="ub-foreign">
      <p className="ub-foreign-banner">
        <strong>Editor disabled.</strong> {summary}
      </p>
      <LinkConflictRepair
        connection={connection}
        catalogConnection={catalogConnection}
        canCleanupTags={canCleanupTags}
        contentReadOnly={contentReadOnly}
        writable={writable}
        docLinks={docLinks}
      />
      <ol className="ub-foreign-list">
        {blocks.map((block, index) => (
          <li key={block.id ?? `index-${index}`}>
            <code>{block.nodeName}</code>
            <span className="ub-muted"> {block.id ?? "(no id)"}</span>
            <pre>{block.text}</pre>
          </li>
        ))}
      </ol>
    </div>
  );
}

function activateThreadKey(
  event: KeyboardEvent,
  docLinks: DocLinkContext | null,
  selectThread: (threadId: string, viaKeyboard?: boolean) => void,
): void {
  if (event.isComposing || event.keyCode === 229) return;
  if (event.target instanceof Element && event.target.closest(".ub-footnote-reference, .ub-footnote-backlink")) return;
  const docId = docLinkFromTarget(event.target);
  if (docId !== null) {
    if (docLinks?.lookup(docId).state === "deleted") {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (event.key !== "Enter" || docLinks === null) return;
    event.preventDefault();
    event.stopPropagation();
    docLinks.open(docId);
    return;
  }
  const anchor = linkAnchorFromTarget(event.target);
  if (anchor !== null) {
    if (event.key === "Enter" && !isExternalHref(anchor.getAttribute("href"))) event.preventDefault();
    return;
  }
  const threadId = threadIdFromActivation(event);
  if (threadId === null) return;
  event.preventDefault();
  event.stopPropagation();
  selectThread(threadId, true);
}

// The shell's presence reading also changes when a caret crosses blocks. Keep
// that parent update outside the editor; its own peer-name/status readers stay
// live, and actual binding inputs still pass through React's props comparison.
const BoundEditor = memo(function BoundEditor({
  connection,
  directoryConnection,
  catalogConnection,
  canCleanupTags,
  author,
  account,
  archived,
  historyActive = false,
  contentReadOnly,
  decisionView,
  docLinks,
  onSelectThread,
}: {
  connection: RoomConnection;
  directoryConnection: RoomConnection | null;
  catalogConnection: RoomConnection | null;
  canCleanupTags: (() => boolean) | undefined;
  author: string;
  account?: import("../../shell/account.js").AccountIdentity | undefined;
  /** Archived documents also withhold comments. */
  archived: boolean;
  historyActive?: boolean;
  /** Title, decision line and blocks cannot change; comments may stay open. */
  contentReadOnly: boolean;
  decisionView: boolean;
  /** See {@link EditorPane}. Must be referentially stable — it binds the editor. */
  docLinks: DocLinkContext | null;
  onSelectThread: SelectThread;
}): ReactElement {
  const host = useRef<HTMLDivElement | null>(null);
  const frame = useRef<HTMLDivElement | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [bindingEpoch, setBindingEpoch] = useState(0);
  const { writable } = useRoomStatus(connection);
  const members = useWorkspaceMembers();
  const githubStates = useGitHubItemStates();
  useEffect(() => {
    if (editor !== null && !editor.isDestroyed) setEditorMembers(editor, members);
  }, [editor, members]);
  const { canEdit: readCanEdit, canCleanup: readCleanupPermission } = useContentPermissions(
    connection, directoryConnection, archived || historyActive, decisionView, canCleanupTags,
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: The epoch rebinds after the synchronous guard destroys an editor that normalization immediately made bindable again.
  useEffect(() => {
    const element = host.current;
    if (element === null) return;
    let liveEditor: Editor | null = null;
    const refreshEditable = (): void => {
      if (liveEditor === null || liveEditor.isDestroyed) return;
      const editable = readCanEdit();
      if (liveEditor.isEditable !== editable) liveEditor.setEditable(editable);
    };
    // setEditable updates the view and can write its content back to Yjs.
    // Let the sync observer render incoming blocks before updating that view.
    // known limit: edits sent before settlement is received can still merge; revisit when the hub enforces settled answers.
    connection.ydoc.on("afterTransaction", refreshEditable);
    directoryConnection?.ydoc.on("afterTransaction", refreshEditable);
    // bindGuardedEditor registers its synchronous guard before binding. A
    // stray root or link conflict arriving later unbinds the editor without
    // deleting it, then useForeignBlocks displays the fallback. Other foreign
    // blocks remain bound as opaque placeholders.
    const binding = bindGuardedEditor({
      element,
      fragment: getBlocksFragment(connection.ydoc),
      awareness: connection.provider.awareness,
      editable: readCanEdit(),
      canEditContent: () => readCanEdit(),
      decisionAnswer: () => isDecision(connection),
      ...(isDecision(connection) || decisionView ? { blockMenuEntries: DECISION_ANSWER_MENU_ENTRIES } : {}),
      canWrite: () => connection.status.writable,
      canCleanupTags: () => readCanEdit() && readCleanupPermission(),
      canNormalize: () => connection.status.writable && connection.status.synced,
      onUnbind: () => {
        setEditor(null);
        setBindingEpoch((epoch) => epoch + 1);
      },
      docLinks,
      workspaceSettings: catalogConnection?.ydoc ?? null,
      githubStates,
    });
    liveEditor = binding.editor;
    const stopSourceStatus = connection.onStatusChange(refreshEditable);
    const stopDirectoryStatus = directoryConnection?.onStatusChange(refreshEditable);
    refreshEditable();
    // Delegate comment-highlight clicks on the host. Document references and
    // external links win over surrounding thread selection so one gesture has
    // one action; the conversation remains reachable from adjacent highlight
    // or rail.
    const selectThread = (threadId: string, viaKeyboard = false): void => {
      if (getAnnotation(connection.ydoc, threadId)?.resolved === true) return;
      onSelectThread(threadId, { viaKeyboard });
    };
    const activate = (event: MouseEvent): void => {
      if (event.target instanceof Element && event.target.closest(".ub-footnote-reference, .ub-footnote-backlink")) return;
      const threadId = threadIdFromTarget(event.target);
      if (handleDocLinkClick(event, docLinks)) return;
      const anchor = linkAnchorFromTarget(event.target);
      if (anchor !== null) {
        // Editable links open through ProseMirror's non-moving handleClick,
        // never this DOM click (which also fires after a selection drag). A
        // read-only link keeps its native target/rel behavior, including links
        // in a data view's noneditable chrome inside an editable document.
        // Refuse other schemes even if an anchor's DOM was changed.
        if (
          (binding.editor?.isEditable && anchor.closest(".ub-chart-panel") === null) ||
          event.shiftKey ||
          !isExternalHref(anchor.getAttribute("href"))
        ) {
          event.preventDefault();
        }
        return;
      }
      if (threadId === null) onSelectThread(null);
      if (threadId !== null) selectThread(threadId);
    };
    // Enter/Space activates only a focused button-role highlight. Capture and
    // stop activation before ProseMirror can split a block; caret typing
    // targets the contenteditable and must remain untouched.
    const activateThread = (event: KeyboardEvent): void => activateThreadKey(event, docLinks, selectThread);
    element.addEventListener("click", activate);
    element.addEventListener("keydown", activateThread, true);
    setEditor(binding.editor);
    return () => {
      element.removeEventListener("click", activate);
      element.removeEventListener("keydown", activateThread, true);
      setEditor(null);
      stopSourceStatus();
      stopDirectoryStatus?.();
      connection.ydoc.off("afterTransaction", refreshEditable);
      directoryConnection?.ydoc.off("afterTransaction", refreshEditable);
      binding.destroy();
    };
  }, [connection, directoryConnection, catalogConnection, docLinks, githubStates, onSelectThread, bindingEpoch]);

  /**
   * Change ProseMirror editable in place to preserve caret, scroll, selection
   * and copying while refusing keys, beforeinput, paste and drop. Use a
   * layout effect so the banner and editor permissions agree in the same
   * painted commit.
   */
  useLayoutEffect(() => {
    if (editor === null || editor.isDestroyed) return;
    editor.setEditable(!contentReadOnly && canEditAnswer(connection, directoryConnection, archived || historyActive, decisionView));
    if (!archived && !historyActive && writable) {
      // Retry repairs suppressed while the link was gone. Content permissions
      // still gate automatic block-id maintenance.
      editor.view.dispatch(editor.state.tr.setMeta("uberblick:writable", true));
    }
  }, [editor, connection, directoryConnection, archived, contentReadOnly, historyActive, decisionView, writable]);

  return (
    <>
      {/* The composer and gutter button use this frame. ProseMirror owns the
          source DOM; the code caption's dedicated slot hosts React chrome. */}
      <div className="ub-editor-frame" ref={frame}>
        <div className="ub-editor" ref={host} />
        {editor !== null && (
          <CardButtonControls
            editor={editor}
            canWrite={() => canWriteContent(connection, contentReadOnly)}
          />
        )}
        {editor !== null && !contentReadOnly && writable && (
          <CodeLanguageControl
            editor={editor}
            canWrite={() => canEditAnswer(connection, directoryConnection, archived || historyActive, decisionView)}
          />
        )}
        {editor !== null && !contentReadOnly && writable && (
          <CalloutControl
            editor={editor}
            canWrite={() => canEditAnswer(connection, directoryConnection, archived || historyActive, decisionView)}
          />
        )}
        {/* Settled answers keep discussion; archives also withhold comments. */}
        {editor !== null && !contentReadOnly && writable && (
          <BlockMenu editor={editor} host={frame} {...(isDecision(connection) ? { entries: DECISION_ANSWER_MENU_ENTRIES } : {})} />
        )}
        {editor !== null && !contentReadOnly && writable && (
          <TableControls editor={editor} host={frame} />
        )}
        {editor !== null && !contentReadOnly && writable && (
          <EmojiMenu editor={editor} host={frame} />
        )}
        {editor !== null && !contentReadOnly && writable && !isDecision(connection) && !decisionView && (
          <FootnoteMenu editor={editor} host={frame} />
        )}
        {editor !== null && !contentReadOnly && writable && (
          <MentionMenu
            editor={editor}
            host={frame}
            docLinks={docLinks}
            // Read the document identity from its current room key, using the
            // shared parser.
            openDocId={parseRoom(connection.room).uuid}
          />
        )}
        {editor !== null && !archived && writable && (
          <CommentComposer
            editor={editor}
            hidden={historyActive}
            contentReadOnly={contentReadOnly}
            ydoc={connection.ydoc}
            catalogConnection={catalogConnection}
            canCleanupTags={canCleanupTags}
            author={author}
            account={account}
            docLinks={docLinks}
            openDocId={parseRoom(connection.room).uuid}
            host={frame}
            onCreated={onSelectThread}
          />
        )}
      </div>
    </>
  );
});

export function EditorPane({
  connection,
  directoryConnection = null,
  segment,
  presence,
  author,
  account,
  catalogConnection = null,
  canCleanupTags,
  archived,
  updatedAt,
  actions = {},
  isDecisionTopic = false,
  topicArchived = false,
  actionTitle,
  deleteRecordSummary,
  docLinks,
  onSelectThread,
  syncReading = {},
  threads = [],
  threadsOpen = false,
  hasReplyDrafts = false,
  onToggleThreads,
  header,
  beforeAnswer,
  afterAnswer,
  statusLink,
  answerClassName,
  copyPath,
  decisionView = false,
  displayTitle,
  historyControl,
  historyActive = false,
}: {
  connection: RoomConnection;
  /** Live decision status and archives, separate from the settings room. */
  directoryConnection?: RoomConnection | null;
  /** The workspace as the address spells it — see {@link DocMetaLine}. */
  segment: string;
  /** This room's presence reading, passed through to {@link StatusLine}. */
  presence: readonly RemotePresence[];
  /** The awareness name this client publishes — the author of its comments. */
  author: string;
  account?: import("../../shell/account.js").AccountIdentity | undefined;
  /** The workspace settings room that owns the curated tag catalog. */
  catalogConnection?: RoomConnection | null;
  canCleanupTags?: (() => boolean) | undefined;
  /**
   * Observe directory tombstones in both directions so remote archive and
   * restore update this pane.
   */
  archived: boolean;
  /** The selected directory stub's edit-freshness hint. */
  updatedAt?: number | undefined;
  actions?: DocumentActionProps;
  isDecisionTopic?: boolean;
  topicArchived?: boolean;
  actionTitle?: string | undefined;
  deleteRecordSummary?: ReactNode;
  /**
   * References use the current workspace address, directory titles and
   * navigation callback; null means no workspace. Keep the object stable
   * because it is a binding dependency.
   */
  docLinks: DocLinkContext | null;
  /**
   * Notify the rail of a clicked highlight or newly created thread. Keep this
   * callback stable because it is a binding dependency.
   */
  onSelectThread: SelectThread;
  syncReading?: DocumentSyncReading;
  threads?: readonly ThreadView[];
  threadsOpen?: boolean;
  hasReplyDrafts?: boolean;
  onToggleThreads?: (() => void) | undefined;
  /** Topic pages supply their shared title. */
  header?: ReactNode;
  displayTitle?: string;
  beforeAnswer?: ReactNode;
  afterAnswer?: ReactNode;
  /** Read-only page chrome in the line under the title. */
  statusLink?: ReactNode;
  answerClassName?: string;
  /** Copy the topic or explicit history selection currently displayed. */
  copyPath?: string;
  /** A known decision route stays read-only while its room metadata catches up. */
  decisionView?: boolean;
  historyControl?: ReactNode;
  historyActive?: boolean | undefined;
}): ReactElement {
  const pane = useRef<HTMLElement | null>(null);
  const [tldrEditorRoom, setTldrEditorRoom] = useState<string | null>(null);
  const revealPresence = useCallback((session: RemotePresence): void => {
    if (session.blockId === null) return;
    const target = document.getElementById(session.blockId);
    if (
      target === null ||
      pane.current === null ||
      !pane.current.contains(target) ||
      target.closest(".ub-editor") === null
    ) {
      return;
    }
    revealFoldedTarget(target);
    target.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);
  const observedMeta = useDocMeta(connection);
  const revision = useDocRev(connection);
  // RoutePane admits only hydrated documents. Its child subscription starts
  // after mounting, so read this exact connection on the first frame too.
  const meta = observedMeta ?? readRoomMeta(connection);
  const decision = decisionView || meta?.kind === "decision";
  const subscribePermissions = useCallback((changed: () => void) => {
    connection.ydoc.on("update", changed);
    directoryConnection?.ydoc.on("update", changed);
    const stopSource = connection.onStatusChange(changed);
    const stopDirectory = directoryConnection?.onStatusChange(changed);
    return () => {
      connection.ydoc.off("update", changed);
      directoryConnection?.ydoc.off("update", changed);
      stopSource();
      stopDirectory?.();
    };
  }, [connection, directoryConnection]);
  const readPermission = useCallback(() => canEditAnswer(connection, directoryConnection, archived || historyActive, decisionView),
    [connection, directoryConnection, archived, historyActive, decisionView]);
  const contentReadOnly = !useSyncExternalStore(subscribePermissions, readPermission);
  const foreign = useForeignBlocks(connection);
  const { writable } = useRoomStatus(connection);
  const openThreads = threads.filter((thread) => !thread.resolved).length;
  const editingTldr = meta?.kind !== "decision" && meta?.tldrOptOut !== true && connection.room === tldrEditorRoom;

  useEffect(() => {
    if (meta?.tldrOptOut === true) setTldrEditorRoom(null);
  }, [meta?.tldrOptOut]);

  // The shared page pane anchors the column beside the sibling rail;
  // document controls use `ub-document-pane` to find their scroll container.
  return (
    <section className="ub-pane ub-page-pane ub-document-pane" ref={pane}
      inert={historyActive} style={historyActive ? { display: "none" } : undefined}>
      <div className="ub-column">
        {archived && (
          <ArchivedBanner actions={actions} title={actionTitle || meta?.title || "Untitled"} decision={decision} topicArchived={topicArchived} recordSummary={deleteRecordSummary} />
        )}
        {/* Keep document kind, tags and revision above the title. */}
        <DocMetaLine
          sidebarToggle={!historyActive && <PaneSidebarToggle />}
          commentsToggle={(threads.length > 0 || hasReplyDrafts) && onToggleThreads !== undefined && (
            <Button variant="plain" size="custom"
              type="button"
              className="ub-threads-toggle ub-pane-threads-toggle hidden max-xl:inline-flex shrink-0 items-center gap-[0.35rem] [font-family:inherit] [font-weight:inherit] ub-type-caption text-secondary-foreground whitespace-nowrap"
              aria-expanded={threadsOpen}
              aria-controls="ub-rail"
              onClick={onToggleThreads}
            >
              Comments <span className="ub-muted">{openThreads}</span>
            </Button>
          )}
          connection={connection}
          catalogConnection={catalogConnection}
          canCleanupTags={canCleanupTags}
          segment={segment}
          meta={meta === null || displayTitle === undefined ? meta : { ...meta, title: displayTitle }}
          actionTitle={actionTitle}
          archived={archived}
          readOnly={!writable}
          contentReadOnly={decision}
          copyPath={copyPath}
          actions={actions}
          isDecisionTopic={isDecisionTopic}
          hasTldr={meta?.tldr != null}
          onEditTldr={() => {
            if (!canWriteContent(connection, contentReadOnly)) return;
            if (getMeta(connection.ydoc).tldrOptOut === true) writeDocument(connection.ydoc, catalogConnection?.ydoc ?? null, () => setTldrOptOut(connection.ydoc, false), undefined, canCleanupTags);
            setTldrEditorRoom(connection.room);
          }}
          onRemoveTldr={() => {
            if (!canWriteContent(connection, contentReadOnly)) return;
            writeDocument(connection.ydoc, catalogConnection?.ydoc ?? null, () => setTldrOptOut(connection.ydoc, true), undefined, canCleanupTags);
            setTldrEditorRoom(null);
          }}
        />
        {header ?? <DocumentTitle
          value={meta?.title ?? ""}
          readOnly={decision || contentReadOnly || !writable}
          // Guard the live write too: a document may become a decision before
          // this readOnly render updates.
          onChange={(value) => {
            if (!canWriteContent(connection, contentReadOnly)) return;
            writeDocument(connection.ydoc, catalogConnection?.ydoc ?? null, () => setTitle(connection.ydoc, value), undefined, canCleanupTags);
          }}
        />}
        {/* The editor draws only for a document that is here: `RoutePane` sends
            everything else to the waiting screen. */}
        <StatusLine
          connection={connection}
          documentLayout
          presence={presence}
          lastUpdated={updatedAt}
          syncReading={syncReading}
          onActivatePresence={revealPresence}
          statusLink={statusLink}
          revision={revision}
          codeChecks={meta?.code_check}
          historyNav={historyControl}
        />
        {meta?.kind === "memory" && <MemoryReview key={connection.room} connection={connection}
          directory={directoryConnection} displayName={author} archived={archived || historyActive} docLinks={docLinks} />}
        {beforeAnswer}
        <div className={answerClassName}>
          {!decision && <TldrCallout
            key={connection.room}
            connection={connection}
            catalogConnection={catalogConnection}
            canCleanupTags={canCleanupTags}
            tldr={meta?.tldr ?? null}
            editing={editingTldr}
            archived={archived || historyActive}
            decision={decision}
            writable={writable && !historyActive}
            onEditingChange={(editing) =>
              setTldrEditorRoom(editing ? connection.room : null)
            }
          />}
          {hasPageFallback(getBlocksFragment(connection.ydoc)) ? (
            <ForeignFallback
              connection={connection}
              catalogConnection={catalogConnection}
              canCleanupTags={canCleanupTags}
              summary={describeForeignBlocks(foreign, { repairable: !(archived || historyActive), decision })}
              contentReadOnly={contentReadOnly || decision}
              writable={writable}
              docLinks={docLinks}
            />
          ) : (
            <BoundEditor
              connection={connection}
              directoryConnection={directoryConnection}
              catalogConnection={catalogConnection}
              canCleanupTags={canCleanupTags}
              author={author}
              account={account}
              archived={archived}
              historyActive={historyActive}
              contentReadOnly={contentReadOnly}
              decisionView={decisionView}
              docLinks={docLinks}
              onSelectThread={onSelectThread}
            />
          )}
        </div>
        {afterAnswer}
      </div>
    </section>
  );
}
