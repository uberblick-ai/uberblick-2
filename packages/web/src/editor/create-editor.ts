/**
 * Share this factory with round-trip tests so they exercise the browser schema.
 */

import { Editor, getSchema } from "@tiptap/core";
import type { Extensions } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import type { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { seedNewInlineParts } from "@uberblick/schema";
import { ContentGuard, decisionAnswerDocEditAllowed } from "./decision-answer.js";
import { BlockIds } from "./block-ids.js";
import type { BlockMenuEntry } from "./block-menu.js";
import { CaretMenuKeys } from "./caret-menu.js";
import { Collaboration } from "./collaboration.js";
import { CommentAnchors } from "./comment-anchors.js";
import { DocLinks } from "./doc-links.js";
import type { DocLinkContext } from "./doc-links.js";
import { ExternalLinks } from "./external-links.js";
import { WebAddresses } from "./web-addresses.js";
import { GitHubLinks } from "./github-links.js";
import type { GitHubItemStates } from "../github-item-states.js";
import { InlineIcons } from "./inline-icons.js";
import { InlineValues } from "./inline-values.js";
import { PersonMentions } from "./person-mentions.js";
import { EmojiTyping } from "./emoji-menu.js";
import { FootnoteTyping } from "./footnote-menu.js";
import { Footnotes } from "./footnotes.js";
import { FootnoteEditing } from "./footnote-editing.js";
import { ToggleHeadings } from "./toggle-headings.js";
import { FocusCaret } from "./focus-caret.js";
import { BlockInputRules } from "./input-rules.js";
import { ListBlocks } from "./list-keys.js";
import { ChartBlock, paletteExtensions } from "./nodes.js";
import { ChartBlocks } from "./chart.js";
import { WireframeBlocks } from "./wireframe.js";
import { AblaufBlocks } from "./ablauf.js";
import { JsonTreeBlocks } from "./json-tree.js";
import { CodeHighlighting } from "./syntax-highlighting.js";
import { TableBlocks } from "./table.js";
import { TerminalBlocks } from "./terminal.js";
import { CardBlocks } from "./card.js";
import { CalloutBlocks } from "./callout-keys.js";
import { FigmaBlocks } from "./figma.js";
import { FigmaCreation } from "./figma-creation.js";
import { DividerBlocks } from "./divider.js";
import { ySyncPluginKey } from "y-prosemirror";
import { cleanupDeletedDocumentTags } from "@uberblick/schema";
import { setEditorTagCatalog } from "./document-write.js";
import { UnsupportedBlockProtection } from "./unsupported-block.js";
import { findForeignBlocks } from "./palette.js";

/**
 * Share one schema; context-dependent behavior belongs to each editor.
 */
export const uberblickSchema: Schema = getSchema(paletteExtensions);

export interface CreateEditorOptions {
  /** Mount point, or `null` for an unmounted editor. */
  element: Element | null;
  /** The document's `blocks` fragment (`getBlocksFragment(ydoc)`). */
  fragment: Y.XmlFragment;
  /** Provider awareness, for remote cursors. */
  awareness?: Awareness | null;
  editable?: boolean;
  /** Block-id source; injectable for deterministic tests. */
  newBlockId?: () => string;
  /** Gate for editor-side CRDT repairs while the room is not writable. */
  canWrite?: () => boolean;
  /** Recheck document content permissions before cleaning deleted tag references. */
  canCleanupTags?: () => boolean;
  /**
   * Per-editor directory and routing context. Null still permits references but
   * leaves them inert because there is no workspace address to navigate.
   */
  docLinks?: DocLinkContext | null;
  /** Shared settings drive presentation without changing the document. */
  workspaceSettings?: Y.Doc | null;
  /** Reader-local GitHub state only affects link decorations. */
  githubStates?: GitHubItemStates | null;
  /** Limit authored block choices and Markdown shortcuts without narrowing the stored schema. */
  blockMenuEntries?: readonly BlockMenuEntry[];
  /** Live content gate, independent of React's last render and repair permissions. */
  canEditContent?: () => boolean;
  /** Enforce the decision answer shape on local transactions and undo/redo. */
  decisionAnswer?: () => boolean;
}

export function createUberblickEditor(options: CreateEditorOptions): Editor {
  // Structured nodes construct empty paragraphs without text children. Insert their
  // shared text before observers/transport publish the creating transaction,
  // so replicas' first keystrokes target one existing CRDT type.
  const ydoc = options.fragment.doc;
  const seedParts = (transaction: Y.Transaction): void => {
    if (options.canWrite?.() !== false) {
      seedNewInlineParts(transaction);
    }
  };
  const extensions: Extensions = [
    ...paletteExtensions.map((extension) => extension.name === "chart"
      ? ChartBlock.configure({ ydoc: options.fragment.doc }) : extension),
    FocusCaret,
    UnsupportedBlockProtection,
    ContentGuard.configure({
      canEdit: options.canEditContent ?? (() => true),
      decisionAnswer: options.decisionAnswer ?? (() => false),
    }),
    BlockIds.configure({
      ...(options.newBlockId === undefined ? {} : { newId: options.newBlockId }),
      ...(options.canWrite === undefined ? {} : { canWrite: options.canWrite }),
    }),
    // Keep behavior outside the shared schema. BlockIds runs before rules so
    // conversions can address the block it identifies.
    options.blockMenuEntries === undefined
      ? BlockInputRules
      : BlockInputRules.configure({ entries: options.blockMenuEntries }),
    // Installed once: reconfiguring plugins on menu mount destroys collaboration
    // views (including its UndoManager). The UI only registers live handlers.
    CaretMenuKeys,
    Footnotes,
    FootnoteEditing.configure({ decisionAnswer: options.decisionAnswer ?? (() => false) }),
    FootnoteTyping.configure({ allowed: () => options.decisionAnswer?.() !== true }),
    // Syntax colors are derived decorations, never stored marks.
    CodeHighlighting,
    // List keys fall through outside items; numbering remains a decoration.
    ListBlocks,
    // TableKit supplies cell editing and navigation; the integration limits
    // cell content and keeps the typed and pasted GFM doors.
    TableBlocks,
    CardBlocks,
    CalloutBlocks,
    DividerBlocks.configure({
      allowPaste: options.blockMenuEntries?.some((entry) => entry.type === "divider") ?? true,
    }),
    FigmaBlocks,
    FigmaCreation,
    // Opening transcript source also pauses its derived playback.
    TerminalBlocks,
    ChartBlocks,
    WireframeBlocks,
    AblaufBlocks,
    JsonTreeBlocks,
    // Directory and routing behavior is per editor; the docLink mark is shared schema.
    DocLinks.configure({ context: options.docLinks ?? null }),
    ExternalLinks,
    WebAddresses,
    GitHubLinks.configure({ settings: options.workspaceSettings ?? null, states: options.githubStates ?? null }),
    InlineIcons,
    InlineValues.configure({ ydoc, decisionAnswer: options.decisionAnswer ?? (() => false) }),
    PersonMentions,
    EmojiTyping,
    ToggleHeadings,
    // Read resolved state from annotations rather than duplicating it in marks.
    CommentAnchors.configure({ ydoc: options.fragment.doc }),
    Collaboration.configure({
      fragment: options.fragment,
      canEdit: options.canEditContent ?? (() => true),
      acceptUndo: (before, after) => options.decisionAnswer?.() !== true ||
        decisionAnswerDocEditAllowed(before, after),
      needsUndoCheck: options.decisionAnswer ?? (() => false),
      awareness: options.awareness ?? null,
      opaqueElements: () => {
        const children = options.fragment.toArray();
        return new Set(findForeignBlocks(options.fragment).flatMap(({ index }) => {
          const element = children[index];
          return element instanceof Y.XmlElement ? [element] : [];
        }));
      },
    }),
  ];

  const editor = new Editor({
    element: options.element,
    extensions,
    editable: options.editable ?? true,
    // ySync supplies stored content on the first view update. A JSON placeholder
    // avoids the framework's default empty-HTML parser under Trusted Types.
    content: { type: "doc", content: [{ type: "paragraph" }] },
    // Reject unknown inserted types so the content parser cannot silently drop them.
    enableContentCheck: true,
    injectCSS: false,
  });
  setEditorTagCatalog(editor, options.workspaceSettings ?? null, options.canCleanupTags);
  editor.on("update", ({ transaction }) => {
    if (ydoc === null || options.workspaceSettings == null || !editor.isEditable || options.canWrite?.() === false || options.canCleanupTags?.() === false || !transaction.docChanged) return;
    const sync = transaction.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean; isUndoRedoOperation?: boolean } | undefined;
    if (sync?.isChangeOrigin === true && sync.isUndoRedoOperation !== true) return;
    cleanupDeletedDocumentTags(ydoc, options.workspaceSettings);
  });
  ydoc?.on("beforeObserverCalls", seedParts);
  editor.on("destroy", () => ydoc?.off("beforeObserverCalls", seedParts));
  return editor;
}
