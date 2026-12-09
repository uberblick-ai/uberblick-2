/** Tool-specific constraints kept out of tools/list; read on demand through per-tool help. */
import { BLOCK_TYPES } from "@uberblick/schema";

const tagGuidance =
  "Read list_tags and check `complete` first. Descriptions are guidance for LLMs on when to apply a tag. " +
  "Reuse existing meanings, even when their names differ from the document's words. Keep a small vocabulary: " +
  "create only missing, lasting, reusable subjects or purposes; avoid synonyms, alternate spellings and " +
  "one-off task, file, issue or version tags. Apply only tags that improve discovery; leaving a document untagged is valid.";

const tagAuthority =
  "A local workspace needs no hub or sign-in. Shared workspaces retain Workspace settings' workspace-admin " +
  "authority and offline settings handling: the hub checks authority when the change arrives. A refused " +
  "change is discarded and the hub's settings restored; the browser reports the refusal. MCP access grants " +
  "no extra rights. Check `applied`, `synced` and `hub`: local application is not hub acknowledgement, and " +
  "a refused change is never reported as `synced: true`.";

const categoryGroupGuidance =
  "Optional group is a non-empty field name. With exactly one series, up to 8 distinct group values among the shown categories " +
  "get palette colours in both themes and a group legend instead of the series legend, with data-table text-cell formatting. " +
  "Colours depend only on the shown values, " +
  "never sort or record order. Absent or null groups use a neutral style without a legend entry. With more than 8 group values, " +
  "the chart draws as if no group were mapped; a diagnostic and write-summary warning name the group field. " +
  "Several series keep per-series colours and legend entries. Whenever group is mapped, tooltip and keyboard category details show " +
  "its value like a data-table text cell, alongside the category and series values; absent or null groups add nothing. " +
  "When groups supply colours, the text alternative names the group field and groups in legend order; the accessible name stays unchanged. ";

const viewFilterGuidance =
  "Line, scatter, category-bar, dot and table mappings accept optional filter, an object with at least one entry, " +
  "for example {\"reference\":\"baseline-a\"}. Each literal top-level field maps to a string, finite number, boolean or null. " +
  "Every entry must match the stored field's JSON type and value exactly; strings compare exactly and nothing is coerced. " +
  "An absent field never matches, even null. Empty objects, non-objects, array or object values are invalid configurations. " +
  "A filter field ruled out by the collection schema is incompatible. Sort, limits, the chart's 5,000-record cap, " +
  "axes, groups, scales and diagnostics use only selected records; live updates re-evaluate the filter. " +
  "When a filter hides records, the chart notice or table footnote says how many it selects, such as 8 of 16 records; " +
  "limit and cap notices count within that selection. No matches show a distinct no-records message and summary warning. " +
  "Write-summary recordCount remains the collection total; plottedCount, series pointCount, rowCount and invalidRecordCount " +
  "count only selected records. ";

const categoryBarGuidance =
  "For named categories use type bar, for example " +
  "`{\"version\":1,\"type\":\"bar\",\"collection\":\"tickets\",\"category\":{\"field\":\"team\",\"label\":\"Team\"}," +
  "\"y\":[{\"field\":\"open\",\"stack\":\"tickets\"},{\"field\":\"closed\",\"stack\":\"tickets\"}],\"orientation\":\"horizontal\"}`. " +
  "category takes field and optional label; y has one to eight numeric series with field and optional label, unit, stack, range and reference. " +
  categoryGroupGuidance +
  "Series sharing a stack name stack; different or absent stack names sit side by side. Bars start at zero, with negative values stacking separately. " +
  "orientation is vertical by default or horizontal. Optional sort names the category field (text order) or a series field (numeric order), " +
  "with direction asc or desc; absent, null and invalid values follow valid values in either direction, and ties keep record-id order. " +
  "Without sort, records keep record-id order. Optional positive-integer limit selects the first N after sorting, up to 5,000 drawn categories, " +
  "with shown/total counts when records are hidden. Equal category values remain separate groups; schema-invalid records or absent/null categories " +
  "are omitted and counted. A category without numeric series keeps an empty group; absent, null and wrong-type series values draw no bar. " +
  "Values are never coerced or calculated. There is one value axis: unit, range, reference and title keep their line meaning, " +
  "including zero and widening ranges for drawn stacks and references. The axis shows a unit only when all series share one, " +
  "counting absent and empty units as equal. References cross the categories. Optional height is 100–600 whole pixels with the usual resize controls. " +
  "Without height, vertical bars keep the line overlay size and horizontal bars grow with category count up to 600 pixels. " +
  "Crowded axis labels are skipped and long labels shortened; hover, tap and keyboard reveal the full category and numeric values in mapping order " +
  "with each series label and unit. A bar click or tap shows values; other drawing clicks and Open chart source open source in editable and read-only documents. " +
  "layout, missing, x, a series type and unknown keys are invalid. Bound bar summaries have status, recordCount, plottedCount and warnings, " +
  "with no record values, series counts or x endpoints. plottedCount counts shown categories with at least one numeric series. " +
  "A chart that cannot draw includes its problem message and warning; every series with no numeric values in the shown categories warns by field name. ";

const dotGuidance =
  "For named categories whose values sit far from zero use type dot, for example " +
  "`{\"version\":1,\"type\":\"dot\",\"collection\":\"systems\",\"category\":{\"field\":\"system\",\"label\":\"System\"}," +
  "\"y\":[{\"field\":\"wer_old\",\"label\":\"Old reference\",\"unit\":\"%\"},{\"field\":\"wer_today\",\"label\":\"Today\",\"unit\":\"%\"}]," +
  "\"connect\":true,\"note\":\"change\",\"sort\":{\"field\":\"wer_today\",\"direction\":\"asc\"}}`. " +
  "A dot mapping takes version 1, type dot, collection, category with field and optional label, and one or two numeric y series " +
  "with field and optional label, unit, range and reference. Optional connect is boolean; connect: true needs exactly two series. " +
  categoryGroupGuidance +
  "Optional note names one top-level field per row; strings appear verbatim, other non-null values as compact JSON, never markup, " +
  "and absent or null notes add nothing. Rows run down the side and values across. One series is filled; with two, the first is hollow " +
  "and the second filled, including the legend. connect joins only pairs with both values. The value axis spans plotted values, ranges " +
  "and references with rounded ticks, without forcing zero; range is a minimum span and distinct references draw neutral lines. " +
  "The axis shows a unit only when all series share one, counting absent and empty units as equal. " +
  "sort, limit, title, height, category eligibility, diagnostics and the 5,000-row cap work as for category bars. " +
  "Each row ends with its full plotted values and units; joined pairs read lower value first with the arrow pointing to the second series " +
  "(9.9 ← 12.5 or 11.1 → 13.6), equal pairs first → second, and unjoined pairs in mapping order, followed by the note. " +
  "The chart calculates no difference, total or share. Long notes shorten with an ellipsis. Crowded row-end text, or values too wide " +
  "to fit beside a usable plot, are omitted; tooltip and keyboard category selection keep the full values and note in mapping order. " +
  "A dot click or tap selects its row; other drawing clicks and Open chart source open source, including in read-only documents. " +
  "Without height, rows grow the chart within 100–600 pixels. orientation, stack, a series note, layout, missing, x, a series type " +
  "and unknown keys are invalid. Bound dot summaries have status, recordCount, plottedCount and warnings from the shared projection, " +
  "with no record values or note text. plottedCount counts shown rows with at least one numeric value; a problem adds its message " +
  "and warning, and every series field with no numeric values adds a warning naming the field. ";

export const toolHelpDetails = {
  list_tags:
    "The existing workspace tag catalog is returned in deterministic name order. Each entry carries the stable canonical " +
    "`id` documents store, its current display `name` and its optional `description`. Documents show only existing catalog tags.\n\n" +
    "`complete` says whether this is the whole workspace vocabulary. It is false while a configured hub has " +
    "not delivered the catalog room to this replica: what is listed is then a local copy that may be missing " +
    "curated entries, and a tag value this replica has never seen is refused rather than assigned. `hub` says " +
    "where that connection stands. Use create_tag to create a missing category, and edit_tag to explicitly " +
    "replace an existing tag's description; neither changes document assignments.\n\n" + tagGuidance,
  create_tag:
    "Create a missing category in the workspace tag catalog. `name` is required: trim surrounding whitespace, " +
    "lowercase letters, then validate at most 30 characters of lowercase letters and digits with single hyphens " +
    "between groups. Optional `description` is one line of at most 300 characters after trimming. Invalid " +
    "arguments and undeclared fields refuse without writing.\n\n" +
    "Repeating an existing normalized name returns its canonical `id`, `name` and optional `description` " +
    "without a duplicate or a description change. Use edit_tag to explicitly replace existing guidance. " +
    "Creation changes no document's assignments; assign the resulting tag with create_doc or set_metadata. " +
    "Unknown assignments still refuse rather than creating tags.\n\n" + tagGuidance + "\n\n" +
    "When `complete: false`, an unseen name is not evidence that a category is missing. Creation remains " +
    "available, but can add an identity that converges with an unseen tag of the same name or recreate a name " +
    "deleted elsewhere. This is the existing settings-sync limit.\n\n" + tagAuthority,
  edit_tag:
    "Explicitly replace an existing tag's usage description, keeping its name, identity and document assignments. " +
    "Pass the existing catalog `id` and required `description`: one line of at most 300 characters after " +
    "trimming, or null to clear it. Blank text also clears it. Keep the guidance aligned with the tag's " +
    "existing meaning.\n\n" +
    "The result returns the canonical `id`, unchanged `name` and optional `description`. Repeating the same " +
    "edit has no further effect. Unknown or deleted ids, invalid descriptions and undeclared fields refuse " +
    "without writing; editing never creates a tag. create_tag reuses an existing normalized name without " +
    "overwriting its description.\n\n" + tagGuidance + "\n\n" + tagAuthority,
  get_help:
    "Read bundled, version-matched product help by topic or exact registered tool name. Omit topic to list " +
    "every topic with its id, title, description and URI. The returned text is the same Markdown as " +
    "uberblick://help/{topic}. Help is workspace-agnostic and never opens or settles a replica; it remains " +
    "available offline and while the replica store is quarantined. Unknown topics refuse with " +
    "unknown_help_topic and list valid topic ids; choose one and retry.",
  render_block:
    "Read one `ablauf` code block's drawing without changing its source, block revisions or document. " +
    "Use get_doc to find the document UUID and block id, then render after writing and fix both diagnostics " +
    "and visible crossings, crowded labels or misplaced nodes before reporting back. This read tool " +
    "also works on a hosted read-only connection. Wireframe, chart and other block types refuse with " +
    "`unsupported_block_type`; only `ablauf` code blocks are supported.\n\n" +
    "Omit `format` for one PNG image content item, 1000 pixels wide with the drawing's aspect ratio kept. " +
    "`width` must be an integer from 100 to 2000, and applies only to PNG. `invalid_render_options` refuses " +
    "an invalid format or width before rendering; use png or svg and a width in that range. The structured answer and its " +
    "compact JSON text copy carry `uuid`, `block_id`, `format`, pixel `width` and `height`, and `drawing`; " +
    "the image bytes are in the image item. `format: \"svg\"` returns `svg` text in that answer instead, " +
    "with natural drawing dimensions and no image item. Like other structured results, the SVG is repeated " +
    "in the compact JSON text copy.\n\n" +
    "PNG dimensions must be finite and positive and total at most 4,000,000 pixels. The server checks " +
    "the computed width and height before allocating a raster. `render_too_large` refuses an invalid " +
    "or over-limit size with no image: choose a smaller `width` or `format: \"svg\"`. " +
    "`render_failed` reports a renderer or rasterizer failure with recovery guidance; failures never " +
    "return a blank or partial image as success.\n\n" +
    "A source with diagnostics still returns the renderer's best-effort drawing. `drawing.status` is " +
    "`clean`, `warnings` or `errors`; `diagnostics` carries source `line`, `severity` and `message`, " +
    "capped at 20 entries. `diagnosticCount` gives the full count when truncated, as writing tools do. " +
    "Flows with `play` sections show the whole drawing before playback.\n\n" +
    "Rendering uses the editor's Ablauf renderer in its light palette, with an opaque light background " +
    "and bundled Geist Mono for measured and drawn labels. Hues can differ slightly from the web editor's " +
    "theme tokens; labels the web draws in its sans face use Geist Mono here, so node widths can differ " +
    "slightly. No browser, network fetch or system font is needed.",
  create_doc:
    "Create a document and publish its directory stub, so every client can discover it through list_docs or " +
    "search. Blocks are optional: pass them to seed the document, or add them later with insert_block. " +
    "Pass `kind: \"memory\"` for an agent memory, with optional `agent`, `repository`, `runtime`, `os` and `session`. Memories have no status " +
    "and refuse status and decision-only fields before creating anything. Agent names are lowercase free text " +
    "without surrounding whitespace; repositories are owner/name and normalize to lowercase. Runtime is claude or codex; os is linux, macos or windows; session is headless or interactive. Unlisted write values refuse with the field and allowed values. A blank scope " +
    "string leaves that side general. Scope fields on other kinds refuse. Find memories through get_memories. " +
    "Footnote seeds use `type: \"footnote\"`, a required `label` and prose `text` or `inline`. Put every footnote after all other seeds; " +
    "`footnote_position` refuses invalid ordering before creating anything. Eligible regular-document prose reads newly written `[^label]` as a reference; " +
    "an explicit reference run uses `footnoteRef: true` on exactly one `[^label]`. Notes and decision answers take no references. See markdown for labels and literal contexts. " +
    "List-item seeds accept optional `list` (`bullet`, `ordered`, `unchecked` or `checked`, default `bullet`) and `indent` " +
    "(integer 0–3, default 0). These fields apply only to list-item blocks; invalid values refuse before " +
    "creating anything. For example, `{\"type\":\"list-item\",\"text\":\"Review notes\",\"list\":\"ordered\",\"indent\":2}` " +
    "creates a nested ordered item. Use `unchecked` for `- [ ]` or `checked` for `- [x]` checklist items. " +
    "Figma seeds take the :::figma body without delimiters, as insert_block does; invalid_figma refuses " +
    "before creating anything. See markdown for keys, accepted links and normalization. " +
    "Chart seeds return a `chart` summary beside each block's id and rev, using this replica's current data. " +
    "A new document has no data yet: a valid mapping reports collection-absent, and invalid JSON reports " +
    "invalid-configuration. These are warnings that leave creation applied. See data for summary fields. " + viewFilterGuidance + categoryBarGuidance + dotGuidance +
    "Ablauf and wireframe code seeds return a `drawing` summary with the diagnostics the web editor lists; " +
    "they never refuse creation either. " +
    "Optional `tldr` supplies a regular document's person-facing summary under set_metadata rules and limit. " +
    "Before creating a decision topic, consult [When to create a decision record](uberblick://help/decisions). " +
    "For decision answer guidance, see [Decision records](uberblick://help/decisions). " +
    "Decision records accept paragraph, code, " +
    "table or a maximal run of adjacent list-item blocks. Other types refuse with decision_block_unsupported; " +
    "more than three answer blocks refuse with decision_answer_too_long, and either writes nothing. " +
    "A decision refuses non-null tldr with " +
    "decision_tldr_unsupported. Creation as decided requires a non-blank answer and valid shape, without " +
    "TL;DR or data. Answer blocks differ from `answer: {who, when, where}`, the recorded person's attribution. " +
    "Decision writes carry no TL;DR review reminder; an editable regular document seeded with blocks does.\n\n" +
    "`tags` is a complete assignment set of existing catalog ids or names. Name matching ignores case. Names are selectors; " +
    "the document stores canonical ids and the answer resolves each id beside its current name. An unknown or " +
    "deleted selection refuses the whole call before a document exists; list_tags is the existing vocabulary.\n\n" +
    "A `description` is REQUIRED; `title` is also required except for a successor with `supersedes`. " +
    "A missing required field creates nothing. Titles need not be unique, and every successful call creates a new page with its own UUID: " +
    "after a lost answer, search for the title before retrying. A title cannot be empty or whitespace: an untitled document cannot be picked out of a listing, " +
    "and set_metadata with `title` is the repair for the untitled ones the web UI creates.\n\n" +
    "Pass `kind: decision` to create a decision record. Its `status` defaults to `open`; `status` " +
    "without `kind` is refused before a document is created. A decision " +
    "may pass `related` as one UUID or a non-empty list of UUIDs of live, locally readable regular pages. " +
    "Every target is validated; a refusal names the offending UUID and a decision target refuses with " +
    "related_not_regular_document. The set is fixed at creation and answers return it as `related`. Any other " +
    "use of `related` is refused before a UUID is allocated or a room is written. A decision may also pass " +
    "`supersedes`, the UUID of a hydrated decision in a live topic it replaces. The reference is immutable, " +
    "and its predecessor's topic is copied forward; a successor without related inherits its whole set. " +
    "An explicit related selects exactly the supplied set for the successor; its predecessor keeps its own set. " +
    "A first record uses its own UUID as topic. `topic` is " +
    "never an input. Supersession is returned by get_doc and is a derived link: backlinks on the earlier " +
    "decision exposes every successor without editing that earlier document. A non-decision target or a " +
    "self-reference is refused before any room is written. An archived predecessor topic is refused with " +
    "`doc_archived` before a UUID is allocated or a room is written; restore the topic before reconsidering " +
    "it. Decisions are created only `open` or `decided`; rejected and withdrawn records must first exist as " +
    "proposals. A decided successor without an answer is refused before allocating a UUID or writing any " +
    "room. Optional `discussion` names a live, locally readable regular document " +
    "for this record's RFC. Create or reuse it first as an ordinary regular document. New " +
    "workspaces include an ordinary `rfc` tag to apply deliberately; connecting never requires or applies " +
    "that tag, creates an RFC or edits the RFC or related pages. A decision target refuses with " +
    "`discussion_not_regular_document`; archived, unknown or unhydrated targets refuse with `doc_archived`, " +
    "`doc_not_found` or `doc_not_hydrated`, before a UUID is allocated or a room is written. `discussion` " +
    "without `kind: \"decision\"` is an argument error. For a new topic, create an open first record with " +
    "related and discussion; it has no answer until one is recorded. For reconsideration, create an open " +
    "successor with supersedes and discussion; the current answer stays in force. In both flows, the title " +
    "names the stable topic or question, never the answer. A topic has one title, stored on its first record. " +
    "Successors take the topic's title: omit title or supply that exact title; a different title refuses " +
    "with field title and creates nothing. A rename through any record renames the topic. " +
    "Decision answer guidance is in [Decision records](uberblick://help/decisions). " +
    "These answer blocks are distinct from " +
    "recorded `answer: {who, when, where}` attribution. A record created decided " +
    "can also name its discussion. Successors never inherit discussion, even when they inherit the related " +
    "pages. set_metadata can correct or clear it only while open; set_status settles, rejects or withdraws " +
    "under the existing recorded-answer contract. The reference is fixed once the record leaves open. " +
    "It is returned separately from curated links and recorded answer attribution. Directory decision " +
    "entries cache discussion, null for none and absent when unknown, and derive answerPreview from the " +
    "first answer paragraph/list; decisions have no TL;DR. " +
    "get_doc on every related page returns its topic marked related, and other linking topics marked linked.\n\n" +
    "`sidebar` is optional and is the only way to say where the document goes: omit it and the document is " +
    "created unpinned (the default, unchanged), or pass `{group: {id, position?}}` to pin it into a group " +
    "that ALREADY exists — the id comes from get_sidebar, `position` is clamped into range and omitted means " +
    "last. There is no `pinned` flag and no `state`: placement implies pinning, so a contradiction cannot be " +
    "expressed. An unknown or empty group id fails with `group_not_found` and creates nothing at all; this " +
    "tool never creates a group, never resolves one by name, and never guesses a default — pin_doc is what " +
    "brings a group into being. The answer echoes the placement it made as `sidebar: {group: {id, name}, " +
    "position}`.\n\n" +
    "This call writes up to three independently persisted rooms — the document, the directory, and the " +
    "sidebar when you place it — so it reports them one by one. The related pages and RFC are never written. " +
    "If the local update log refuses a write part-way, the call fails with `persistence_failed` carrying the " +
    "`uuid`, the rooms already `completed`, the `failed` room, `rolledBack: false`, and a stage-aware " +
    "`recovery` line — the earlier rooms stay durable, and recovery never risks creating the decision twice.",
  get_doc:
    "`get_doc` reads one document by UUID: its metadata, blocks and comment threads. Read a document before editing it; its blocks carry the ids and revisions an edit asserts.\n" +
    "\n" +
    "## Read, then edit\n" +
    "\n" +
    "```text\n" +
    "get_doc({uuid: \"<document-uuid>\"})\n" +
    "→ blocks: [{id: \"<block-id>\", type: \"paragraph\", text: \"Review on Friday.\", rev: \"<rev>\"}], …\n" +
    "\n" +
    "edit_block({uuid: \"<document-uuid>\", block_id: \"<block-id>\",\n" +
    "  old_text: \"Review on Friday.\", new_text: \"Review on Monday.\", rev: \"<rev>\"})\n" +
    "```\n" +
    "\n" +
    "Copy the returned text and rev into the edit. A block's rev checks this replica's current text at call time; it is not a lock. The page-level rev covers the whole text and matches the “rev …” the web shows below the title; code checks record it. These hashes differ from the hub revision IDs returned by list_revisions. Read an earlier state with get_revision; its blocks carry no edit rev.\n" +
    "\n" +
    "## What comes back\n" +
    "\n" +
    "- List items return `list` (`bullet`, `ordered`, `unchecked` or `checked`) and `indent` (0–3). Checklist styles correspond to Markdown `- [ ]` and `- [x]`; their markers are not part of `text`. `get_revision` returns the same list fields.\n" +
    "- Footnotes return `type: \"footnote\"`, `label` and their prose text and formatting. References return as separate `inline` runs with `footnoteRef: true` and exactly one `[^label]`, including adjacent references. `get_revision` returns the same fields.\n" +
    "- Metadata: `title`, `description` and `tldr` (null when unwritten), `tags`, `links` and, when known, `createdAt`: the creation time as an ISO 8601 UTC string on the creating replica's clock, such as `2026-10-21T18:36:13.213Z`. It is omitted when unknown or outside the supported date range. A regular page whose TL;DR a person removed on purpose returns `tldrOptOut: true`; set_metadata explains opting back in.\n" +
    "- Memories also return `text`, their visible block texts joined with blank lines, and `version`, covering title, description, content and scope. To replace the memory with save_memory, supply that version and its whole literal plain text. Replacing changed text does not preserve block formatting. A change made since the read refuses with the current memory to merge. Optional `source` names the memory-tool call that wrote the current content; `confirmation` carries `confirmedAt` (ISO 8601 UTC on the confirming computer's clock) and optional `source`. Both are omitted if their recorded version no longer matches the current memory, including after other tools or clients edit it. Archived memories also return optional `archiveSource`, naming the archive_memory call that archived them. These are caller-stated traces, not verified authorship.\n" +
    "- Memories return `reviewState`: new, reviewed, changed-since-review or due. Optional `review` names `reviewedBy`, `reviewedAt` (ISO 8601 UTC), `reviewedWhere` (web) and the reviewed `version`. The state compares the memory itself with what the person reviewed; content changes count regardless of the writing clock. An unchanged review becomes due after more than 90 × 24 hours on the reading computer's clock. Review metadata stays outside version. New or changed-since-review memories are hints to verify before relying on them; reviewed or due memories are text a person accepted, usable where they still hold. Review never gates delivery, and no MCP tool sets or clears it.\n" +
    "- Blocks with `id`, `type`, `text` and `rev`. Prose `text` returns the written characters without Markdown markup; stored links, including automatically linked web addresses, appear in `inline`. A formatted paragraph, heading, list item, quote, callout or footnote also carries `inline`: runs, each with `text` and `marks`, covering the whole text in order. Marks are `bold`, `italic`, `strike`, `inlineCode`, `link`, `docLink` and `footnoteRef`; unmarked runs carry `marks: {}`. The runs use insert_block's input shape and can be passed back unchanged, subject to its normal validation of document-link targets. Plain prose and non-prose blocks omit `inline`. get_revision returns the same formatting runs for historical prose, without block edit revs. Tables return GFM and `column_widths`: one entry per column rounded to whole CSS pixels, or null for an unsized column. Widths stay outside block and page `rev`; historical reads omit them. Cards and embeds return their container content; see markdown. Prose that links other documents still carries `doc_links` ranges.\n" +
    "- Comment threads with their anchors, for annotate to reply to, resolve, move, edit or delete. Every comment returned by get_doc and annotate has a stable `id`, used as `comment_id` when editing or deleting. Edited comments also return `editedAt`, the last edit time as an ISO 8601 UTC string that the web's `(edited)` marker reads; unedited comments omit it. Comments may include `account`, the writing client's GitHub username, and `agent`, either `claude` or `codex`. These optional fields are display hints, not verified authorship. Stored principal identity and person/agent kind are not returned.\n" +
    "- `code_check` on regular pages: the latest comparison per repository, or [] when never checked.\n" +
    "- Decision context: a regular page lists the topics it owns (related) and the topics that link to it (linked), one list_docs topic row each that names the topic's records by UUID in `inForce`, `pending` and `conflicts`. A decision record returns its status, related pages in `related` (omitted when it has none), discussion, predecessors, successors and `resolution`: its topic's `inForce`, `pending` and `conflicts` as record UUIDs, plus `archived`. Predecessor and successor entries carry `createdAt` and `updatedAt`, topic rows `updatedAt`, when known, as ISO 8601 UTC strings; timestamps outside the supported date range are omitted. It is context, not permission to act; see decisions.\n" +
    "- `data`, when the document has structured data: collection names and record counts. Read records with get_data.\n" +
    "\n" +
    "## Constraints\n" +
    "\n" +
    "Archived and decided documents stay readable. A permanently deleted UUID refuses with doc_deleted. A missing or unavailable document refuses with recovery guidance, never an empty document.",
  list_revisions:
    "List a known document's automatic revisions from this computer's history cache, newest first, including an archived document. " +
    "A cached read sends no hub request. When connected, a missing catalog downloads into the cache before answering, within a bounded wait. " +
    "If the wait expires, revisions_downloading says the download continues; retry later to read what it stored. " +
    "The whole cached list is returned without paging. An empty list means a complete downloaded catalog records no revisions. " +
    "A first download that failed is not an empty history: revisions_not_downloaded says Connect once to download history.\n\n" +
    "The result includes `history`: `complete` says the hub's full list was downloaded, independent of snapshot coverage; " +
    "`lastRefresh` is its last successful refresh as an ISO 8601 UTC string, or null; `refreshFailed` says the last refresh failed; " +
    "`offline` says this reader cannot currently reach the hub; and `newestDownloadedRevision` names the newest checksum-matching " +
    "cached snapshot, or null. It identifies the newest downloaded state, without claiming it is the hub's current state. " +
    "Downloaded history stays readable offline, while signed out or after access is refused. " +
    "Pass `refresh: true` to require an online catalog revalidation through the cache, particularly after an unknown naming or restore outcome; " +
    "wait for a successful refresh before deciding whether to retry the mutation.\n\n" +
    "Each entry has `id`, `author`, `startedAt`, `endedAt` and `name`. A name is null or " +
    "`{text, namer, namedAt, canManage}`; its namer has the same account/surface shape as author and identifies who set its current text. " +
    "Cached `canManage` reflects this account's write access and the document's archive state at the last refresh, whoever named it; it is not current authorization. " +
    "A rename records the renaming account, surface and hub time as `namer` and `namedAt`. The author is " +
    "`{githubUsername, surface: {kind, name}}`, using the author's current GitHub username, or null when unknown. " +
    "`startedAt`, `endedAt` and `name.namedAt` are ISO 8601 UTC strings, such as `2026-10-21T18:36:13.213Z`: " +
    "null `startedAt` means an unknown start for content from before history began, " +
    "and null `endedAt` means the revision was open at the last catalog refresh.\n\n" +
    "Pass an entry's `id` as `revision` to get_revision or get_data. It is a hub revision ID, distinct from " +
    "get_doc's page and block `rev` content hashes. restore_revision accepts the same revision IDs. " +
    "A UUID unknown to this workspace refuses with doc_not_found before contacting the hub; a permanently " +
    "deleted document refuses with doc_deleted. Decision records use the same history, including archived records. See tool-contracts for history failures and recovery.",
  name_revision:
    "Call only when a person asks to name the current document state. Supply `uuid` and a `name` of " +
    "1 to 100 characters on one line. The hub verifies that this client's displayed title, visible blocks " +
    "and structured data match its current state. Pending local changes or unseen remote content refuse " +
    "with revision_stale_state; synchronize and reread before naming. Requires write access to a live " +
    "team-hub document. Naming closes the current stretch without changing its author or document content, " +
    "and records the naming account, MCP client surface and hub time. An already named state refuses " +
    "with revision_already_named and existingName. Anyone with write access can rename or remove the name in the web while the document is not archived.\n\n" +
    "Success returns the named `revision`, `applied: true` and `synced: true`: the hub applied and " +
    "acknowledged its naming transaction. Its result writes through to the cached catalog before returning; if that cache update fails, " +
    "the acknowledged result still reports applied: true and synced: true, and the hub's name notice refreshes the cache later. " +
    "This hub-only metadata writes no local document log and cannot be queued offline. A known " +
    "refusal reports applied: false. If a sent request loses its reply, revision_naming_outcome_unknown " +
    "reports applied: null, partial: false and synced: false. Call list_revisions with refresh: true and wait for a successful refresh before retrying; " +
    "reason unsupported means an admitted hub stayed silent, while unreachable means transport failed. " +
    "Decision records can be named in any status; archived records remain read-only.",
  restore_revision:
    "Restore a live team-hub document's title, visible blocks and structured data from a revision ID returned " +
    "by list_revisions. The hub closes the current revision and records the restore as its own closed revision, " +
    "authored by the restoring GitHub account and MCP client. Later edits start another revision. All history " +
    "stays readable; restoring the revision before the restore undoes it. An already identical state writes " +
    "nothing and returns applied: false with the current revision. Success otherwise returns the new revision " +
    "in list_revisions form, applied: true, synced: true and hub. Content reaches clients through normal sync, followed by a background history refresh. " +
    "The restore does not write through to the cache, so a cached list_revisions can omit its new entry until that refresh.\n\n" +
    "Requires write access, a non-archived document and a copy matching the hub with nothing pending; otherwise " +
    "revisions_forbidden, doc_archived or revision_stale_state refuses without writing. Review current content " +
    "and synchronize before retrying stale state. restore_doc instead makes an archived document live.\n\n" +
    "Unchanged blocks retain ids, edit revs and comment anchors. Threads and replies, tags, pins, code checks, " +
    "description and TL;DR stay. Threads in replaced or removed text lose their anchors; restoring the text " +
    "again does not reattach them. Edits another replica makes inside replaced or removed blocks before " +
    "receiving the restore are dropped, including offline edits; edits elsewhere land on top.\n\n" +
    "A sent request whose reply is lost reports revision_restore_outcome_unknown with applied: null, " +
    "partial: false and synced: false. Call list_revisions with refresh: true, wait for a successful refresh, and read get_doc before retrying: the restore may have " +
    "committed. reason unsupported means an admitted hub stayed silent; unreachable means transport failed. " +
    "Decision records follow their existing edit rules: a decided answer refuses with decision_read_only. Naming remains available independently of that answer lock.",
  get_revision:
    "Read a known document as it was at the hub revision ID from list_revisions, including an archived document. " +
    "The result returns `uuid`, `revision`, `title`, visible `blocks`, `data` and `history`, the cache status described by list_revisions. Blocks use get_doc's shape " +
    "and canonical table, card and Figma text, but carry no block `rev`. The result has no page `rev`, comment " +
    "threads, tags, description, TL;DR, code checks or decision context.\n\n" +
    "`data` is get_data's area summary, or null when absent: collection names, record counts, validity and " +
    "invalid-record counts, canonical UTF-8 bytes, area validity and area error count. It has no schemas or " +
    "record values; read those deliberately with get_data using the same `uuid` and `revision`.\n\n" +
    "This read answers from a checksum-verified cached snapshot without changing the live document. A cached read sends no hub request. " +
    "When connected, a missing catalog or snapshot downloads into the cache within a bounded wait; revisions_downloading means it continues after the wait. " +
    "Offline, an uncached revision refuses with revisions_not_downloaded and connecting fetches it; downloaded snapshots remain readable while signed out or refused. " +
    "A snapshot outside this computer's retention limit is kept only while the read holds it. Revision IDs are distinct from get_doc's page and block `rev` content hashes. " +
    "A revision absent from the cached catalog is revalidated online before revision_not_found; offline its absence means not downloaded. " +
    "Unknown document UUIDs refuse with doc_not_found before contacting the hub, and permanently deleted " +
    "documents refuse with doc_deleted. Decision records use the same history, including archived records. A hub without snapshot checksums refuses with revisions_unsupported; update the hub. See tool-contracts for history failures and recovery.",
  get_data:
    "Read structured data deliberately. Without `collection`, return `data: null` for none, or an area " +
    "summary of collection names, record counts, validity and invalid-record counts, canonical UTF-8 bytes, " +
    "area validity and area error count. Summary reads return no schemas, record values or id lists.\n\n" +
    "With `collection`, return its raw schema, validity, collection-level errors, counts and one detached " +
    "page of records. Each record has `id`, `value`, `valid` and its errors. Records are in Unicode " +
    "code-point id order, starting exclusively after `after`. `limit` defaults to 100, at most 1000; 0 reads " +
    "only the schema. `max_bytes` defaults to 65536 (64 KiB), at most 1048576 (1 MiB). It bounds canonical " +
    "JSON of the page's `{id, value}` array, including brackets and commas, excluding schema, diagnostics and " +
    "MCP formatting. A nonzero-limit page always includes the first remaining record, even if it exceeds that " +
    "budget. These bounds do not bound the full response size or client token count. `bytes` reports those " +
    "canonical page bytes.\n\n" +
    "`next_after` is the last returned id when more remain, otherwise null; `complete` states whether the " +
    "filtered collection is exhausted. For schema-only reads with remaining records, keep the current cursor " +
    "and use a positive limit to advance. Optional `ids` (up to 1000) filters the same ordered paging and " +
    "returns `missing_ids` for requested ids absent from the collection. Live cursors are not snapshots: " +
    "following them visits each record exactly once only while the data stays unchanged.\n\n" +
    "Optional `revision` selects the hub revision ID returned by list_revisions, distinct from get_doc's " +
    "page and block `rev` content hashes. It reads the revision's data from this computer's checksum-verified history cache with the same summary " +
    "and bounded collection paging, including for archived documents. Pass the same revision on every page " +
    "to keep reading that revision; an open revision can still change between calls. Historical results include `history`, the cache status described by list_revisions. " +
    "A missing catalog or snapshot downloads when connected within a bounded wait; revisions_downloading means the download continues after that wait. " +
    "Offline, an uncached or evicted snapshot refuses with revisions_not_downloaded; a paging cursor does not keep a snapshot downloaded. " +
    "For example, `get_data({uuid, revision, collection: \"observations\", " +
    "limit: 100})` pages that revision's observations. An unknown revision, including one from another " +
    "document, refuses with revision_not_found after online catalog revalidation; offline it reports not downloaded. It never falls back to live data. See tool-contracts for " +
    "history failures and recovery. Decision records use the same history, including archived records.\n\n" +
    "Merged invalidity is observed through the shared reader without dropping, repairing or writing values.",
  list_docs:
    "Documents in the workspace, from the synced directory document — never from locally observed creations. " +
    "Every row carries `uuid`, `title`, `tags`, `description`, `updatedAt` and `openThreadCount` when known, and " +
    "`pinned`; archived rows listed with `include_deleted` add `deleted: true`. Code checks, creation stamps, " +
    "decision authority and threads are read per document with get_doc.\n\n" +
    "The unfiltered orientation listing omits decisions and memories. `kind: \"memory\"` lists only memories, " +
    "marked with `kind: \"memory\"` and their optional agent, repository, runtime, os and session scope. Pass any `kind`, `status`, `tag` or `has_open_threads` " +
    "predicate to ask for its exact matches, including matching decisions; `kind: \"decision\"` lists decision " +
    "topics with one row per topic. Each row presents the record in force, else a pending record, else the " +
    "first record, with `kind`, `status`, `topic`, `discussion` and `answerPreview`, and names the topic's records " +
    "by UUID: `inForce` (null when no answer is in force), every `pending` record and every conflicting maximal " +
    "decided record in `conflicts`. A status, tag or open-thread predicate matches a topic if any live record matches; each " +
    "predicate may match a different live record. Resolution still uses its whole graph. `include_superseded: " +
    "true` returns one row per record, with predicates applied per record and no topic UUID lists. Permanently deleted UUIDs are always excluded. `include_deleted` admits archived topics " +
    "but is not a predicate and does not lift the default omission, so an archived decision needs it together " +
    "with a matching predicate. A fresh replica can list the whole corpus once the directory room has " +
    "synced; until then `complete` is false and `directoryHint` says why. A local workspace's listing is " +
    "always complete, because every replica on this computer shares one log. See [Decision records](uberblick://help/decisions) for decision answer guidance.\n\n" +
    "A decision row's `discussion` caches the record's RFC UUID, null when none or absent when unknown until a " +
    "newer client repairs the stub. Listed with `include_superseded: true`, each pending proposal therefore names " +
    "its own discussion without opening its room. The reference is distinct from curated links and recorded " +
    "answer attribution. `answerPreview` is plain text of the first answer paragraph or list, list items " +
    "joined by `; ` and whitespace collapsed, at most 300 characters with `…` when cut. It is null when " +
    "neither exists, and absent when unknown. Decisions have no TL;DR.\n\n" +
    "Every row, regular or decision, carries " +
    "`openThreadCount` when known: the count of that document's threads whose `resolved` is not `true`, " +
    "including threads whose anchored text was deleted (`range: null`). Resolved threads do not count; " +
    "replies do not add threads. An absent field means the stub cache is unknown, not zero. " +
    "`has_open_threads: true` matches known counts of at least one and combines with the other filters. " +
    "`has_open_threads: false` refuses at argument validation. A topic matches through any live record " +
    "(not rejected or withdrawn), including a superseded answer, while its representative's own count may " +
    "be zero or unknown. With `include_superseded: true`, the predicate applies to each record instead.\n\n" +
    "To discover topics, call `list_docs({has_open_threads: true})`. To read every matching document's " +
    "threads, call `list_docs({has_open_threads: true, include_superseded: true})`, then `get_doc` on each " +
    "hit for threads and anchors, then `annotate` with `thread_id` to reply or resolve. Resolving is final. " +
    "A new thread may cover resolved text, detaching the old conversation. Resolving " +
    "the last open thread sets that document's count to zero and removes its per-record match; the topic " +
    "leaves the topic-row filter when none of its live records matches.\n\n" +
    "Hydrated MCP and web replicas recompute the cache after document changes, including peer updates. " +
    "Local `annotate` results are reflected in the next listing; web changes appear once synced. Existing " +
    "live documents gain a known count on hydration or replay without a thread change. Whole-entry stub " +
    "writes use Yjs ordering: during version skew an older writer can drop the field, making it unknown " +
    "and excluding it from the filter until a current replica sees another document change or replays it " +
    "on restart. Archived regular stubs are not repaired; restore supplies the current count.\n\n" +
    "`description` is the document's own one-or-two-sentence description, cached in the stub so this listing " +
    "answers with it without opening a single room — read it before deciding what to get_doc. It is null for " +
    "a document nobody has described yet; documents created in the web UI start that way, and set_metadata " +
    "with `description` fixes one.\n\n" +
    "`pinned` says whether the sidebar carries the document as an entry point — derived from the sidebar doc, " +
    "read with get_sidebar. Unpinned documents are fully alive; the flag separates entry points from the long " +
    "tail.\n\n" +
    "`updatedAt` is an ISO 8601 UTC string, like `2026-10-21T18:36:13.213Z`, " +
    "omitted when unknown or unrepresentable as a date — an approximate edit time, not history. " +
    "It says when someone changed the document, not when a replica noticed: each replica stamps only " +
    "for the changes it made itself, so a document you never edit keeps the stamp its editor wrote. " +
    "Concurrent stamps resolve to the greater value, so a future-skewed clock pins the hint until a later " +
    "stamp exceeds it. It is also deliberately coarse — at most one re-stamp every few minutes of its own " +
    "edits, immediately on a metadata or cached thread-count change. A code check leaves updatedAt unchanged when it is the document's only change. It comes from the clock of whichever replica wrote it, " +
    "so treat it as approximate, and expect it to be missing on a stub written before it existed.\n\n" +
    "Decision rows include `kind` and their compatible `status`; ordinary documents omit both. The " +
    "optional `kind` and `status` filters are answered from those directory stubs without opening a document " +
    "room, and combine with `tag` and `has_open_threads`. A tag filter accepts a catalog id or current name, ignoring name case; a value this " +
    "catalog does not have is refused rather than answered with an empty listing. Each returned assignment " +
    "carries its canonical id, current name and optional description. Only existing catalog tags are displayed.",
  get_memories:
    "Before starting work and whenever you look for a memory, call `get_memories` with your agent name, repository, runtime, operating system and session, " +
    "then read relevant memories with `get_doc`. The index comes from the directory without opening document rooms. " +
    "Each live memory carries `uuid`, `title`, `description`, optional `agent`, `repository`, `runtime`, `os` and `session`, and `updatedAt` " +
    "when known and representable, as an ISO 8601 UTC string. Optional `source` names the last memory-tool writer; " +
    "`confirmation` carries `confirmedAt` and optional confirming `source`. Every row has `reviewState`: new, reviewed, changed-since-review or due. " +
    "New or changed-since-review memories are hints to verify before relying on them. Reviewed or due memories are text a person accepted; rely on them where they still hold. " +
    "All states reach agents. Only a person in the web app marks a review; no MCP tool sets or clears one. Archived memories never appear.\n\n" +
    "Every supplied filter includes memories naming its value or no value; the five filters combine. " +
    "Omitting a filter leaves that field unfiltered; no filters returns every live memory. Repositories " +
    "compare in lowercase. Runtime, os and session filters accept lowercase tokens starting with a letter and containing letters, digits or hyphens, including values from future releases, matched exactly. Malformed or blank filters refuse with recovery; omit a filter to leave it unfiltered.\n\n" +
    "`complete` and optional `directoryHint` follow list_docs: an incomplete directory may miss memories. " +
    "Local writes appear in the next call even before hub acknowledgement. `updatedAt` is an approximate " +
    "authoring-clock edit hint, not history. Known limit: source and confirmation come from the last memory-tool write " +
    "and may predate later edits through other tools or clients; get_doc checks that they cover the current version. " +
    "Review state compares the current cached content with the reviewed version, not updatedAt. An unchanged review becomes due after more than 90 × 24 hours on the reading computer's clock. " +
    "Known limit: rows read the directory, so a released-client change may appear only after a current replica opens the memory. get_doc compares with the memory itself. " +
    "Create, replace and confirm memories with save_memory and archive them with " +
    "archive_memory. Merge a returned look-alike and archive the duplicate; after a version refusal, merge into " +
    "the returned currentMemory and save again with its version and a new operation_id.",
  save_memory:
    "Use this memory-only tool to create or replace what an agent learned. Without uuid, save_memory creates a " +
    "live memory from title, description, literal plain text and optional agent, repository, runtime, os and session. A null description " +
    "leaves it unwritten or clears it on replacement. Text is not parsed " +
    "as Markdown; line breaks stay literal. Omitted scope applies generally, and a repository is normalized to " +
    "lowercase. Runtime is claude or codex; os is linux, macos or windows; session is headless or interactive. Unlisted write values refuse before writing, naming the field and allowed values. A known page or decision refuses with memory_required; an unknown UUID refuses without writes. " +
    "The next get_memories and get_doc on this replica show the saved memory.\n\n" +
    "Name `source` on every call: `{reference: \"owner/name#number\", run: \"run-token\"}` with either field or both. " +
    "A delivery run names its assigned issue or pull request and run identifier; an interactive session names the issue or pull request it works on. " +
    "The reference must be an owner/name#positive-number GitHub item; run is 1–128 ASCII letters, digits, hyphens or underscores. " +
    "Empty objects, URLs, paths, domains, email addresses and free text refuse without writes. Source is caller-stated, not verified authorship. " +
    "Omitting it succeeds and records none. Creating or changing content records this call's source, clears earlier confirmation, " +
    "and never keeps an earlier writer's source for new content. An unchanged replacement preserves the content source and confirmation. Source and confirmation stay outside the memory version. " +
    "A person's review also stays outside version and is never set or cleared by this tool. Content changes make it changed-since-review; confirmation leaves it unchanged. " +
    "New or changed-since-review memories are hints to verify before relying on them; reviewed or due memories are accepted text, usable where they still hold.\n\n" +
    "To replace a memory, read it with get_doc, then supply uuid, version and the complete replacement title, " +
    "description, text and scope. Omitting any scope field clears that field to general scope. The memory's " +
    "version covers title, description, content and scope; the block-only rev is not its replacement version. " +
    "A stale version refuses with stale_memory and currentMemory, containing the current uuid, title, " +
    "description, text, scope and version in the form this tool accepts. Merge your change into currentMemory and " +
    "save again with that version and a new operation_id. Nothing is written on refusal. The comparison is against " +
    "this replica after settling with the hub: a change from another replica that has not arrived, including an " +
    "offline edit, is unseen and can merge later under ordinary Hub sync conflict rules. Earlier title and text " +
    "remain in automatic history; description and scope are not part of revision history.\n\n" +
    "When you rely on a memory and find it still true, confirm it with `confirm: true`, `uuid`, the `version` you read and your source. " +
    "Omit title, description, text and all scope fields. Confirmation records only its time on this computer's clock and the confirming source; " +
    "title, description, text, scope, version, content source and updatedAt stay unchanged. An outdated version refuses with stale_memory and " +
    "currentMemory without writing; read and check the current memory before confirming again.\n\n" +
    "Every successful save returns memory and similar_memories: up to five other live memories matching words in " +
    "the saved title or description, in title-weighted relevance order. Similarity is advice and never refuses the save. Read a look-alike, merge overlapping " +
    "facts into one memory with its current version, then archive the duplicate with archive_memory.\n\n" +
    "Supply a new operation_id for each intended operation. Repeating its identical input on this computer returns " +
    "the first successful result without writing again, including after the MCP server restarts. A refusal before a " +
    "write records no result; follow recovery and retry identical input with the same operation_id. Reusing an operation_id with " +
    "different input refuses with operation_id_conflict. Permanent deletion overrides replay: once this replica " +
    "learns that the target memory was deleted, its operation records retain none of that memory's content and a " +
    "retry refuses with doc_deleted without recreating it. A deleted memory is also removed from replayed " +
    "similar_memories. Document and directory log writes and the operation record commit in one local transaction; " +
    "results report each room's hub acknowledgement separately.",
  archive_memory:
    "Archive a memory with the same directory tombstone and sidebar unpin as archive_doc. The memory leaves " +
    "get_memories, listings and search; its content stays readable by UUID. restore_doc makes it live again " +
    "without restoring its pin. A page or decision refuses with memory_required, and an unknown UUID refuses " +
    "without writes. Document, directory and sidebar log writes and the operation record commit in one local transaction; " +
    "results report each room's hub acknowledgement separately.\n\n" +
    "Supply `source` on every archive, using the save_memory source shape and validation: a delivery run names its assigned issue or pull request " +
    "and run identifier; an interactive session names its issue or pull request. Omitting source succeeds and records none. " +
    "While the memory stays archived, get_doc shows this archive's optional `archiveSource` beside the source of its content. " +
    "Content source, confirmation and a person's review survive archive and restore. This tool never sets or clears a review. A call on an already archived memory preserves the source of its existing archive.\n\n" +
    "The operation_id makes this archive replayable on this computer, including after an MCP restart. Repeating " +
    "the same operation_id and input returns its first successful result and does not archive or unpin again. " +
    "A refusal before a write records no result; follow recovery and retry identical input with the same operation_id. Different " +
    "input with that id refuses with operation_id_conflict. Permanent deletion is the exception: once this replica " +
    "learns the memory was deleted, the operation keeps none of its content and retries refuse with doc_deleted.",
  search:
    "Full-text search over live document titles, descriptions, content, assigned tag names and code block languages, from the local FTS5 index. " +
    "Languages use their Markdown fence names, including `chart` and `terminal`, without aliases: `ts` does not match `typescript`. " +
    "Record values are not searched. The index " +
    "is derived from the replicas and updated as updates are observed, so it reflects edits from any client " +
    "this replica has seen. Archived documents stay out until restored; use `list_docs` with `include_deleted` " +
    "to find them.\n\n" +
    "Matching is any-word: any searchable word in `query` can match a document. Letters " +
    "and digits make a term; punctuation and emoji are not terms, so a query holding only those matches " +
    "nothing. An underscore-separated group matches its words as an adjacent phrase: `list_docs` matches both " +
    "`list_docs` and `list docs`, but not `a list of docs`. English word forms use FTS5's Porter stemmer: " +
    "`launch` finds `launching` and `launched`. Other languages match exact words or prefixes. Case and accents " +
    "fold, so `ecole` finds `École`. A trailing `*` makes a prefix match: `work*` finds `worktree` and `workspace`; " +
    "prefixes match stems, so `withdraw*` also finds `withdrawal` and `withdrawing`. A prefix past the stem can miss: " +
    "`decisi*` can miss `decision`; search the whole word or a shorter prefix, `decis*`. No hits means no indexed " +
    "document matched any query word under those rules; it does not " +
    "by itself mean the index is empty.\n\n" +
    "Results use title-weighted bm25 relevance: a title word weighs more than the same word elsewhere, " +
    "without guaranteeing that every title match beats a body-only match or that more matched words come first. " +
    "Pass `kind: regular` for regular documents, including stored requirements, or `kind: decision` for all " +
    "decision records, including superseded, rejected and withdrawn records. `kind: memory` returns only memories, " +
    "marked with `kind: \"memory\"`; `kind: regular` excludes them. An omitted kind searches all kinds. Pass `tag` as one catalog id or " +
    "current name (case ignored), or a nonempty list. Any listed tag matches; carrying more listed tags boosts the word " +
    "score. Filters combine and apply before `limit`, which defaults to 20 and accepts up to 100. Unknown tags " +
    "refuse.\n\n" +
    "Every hit carries `kind`, `description` (null when unwritten), a snippet and canonical tag assignments " +
    "with current names and optional descriptions; only existing catalog tags appear. Every decision hit carries `state`: `in-force`, `superseded`, " +
    "`open`, `rejected`, `withdrawn` or `conflict`. State is resolved from the current topic records, so a " +
    "previously indexed answer can become superseded without being edited. Tag-name matching uses the names " +
    "the hit shows, updated when catalog tags are renamed.",
  find_decisions:
    "Find every live decision record whose prose links one GitHub issue or pull request. This replica-local " +
    "derived index reads only external link hrefs in decision prose; display labels, unlinked text, source " +
    "blocks and non-decision documents do not contribute references. It reflects updates this replica has " +
    "observed and indexed and may lag unseen or unindexed content. The lookup opens no decision document room " +
    "and makes no GitHub API call.\n\n" +
    "Pass `github_ref` as owner/repo#n or an http(s) github.com URL with /issues/n or /pull/n. Owner and " +
    "repository case, the issue/PR path spelling, and further path, query or fragment after the number all " +
    "identify the same item. The answer returns its normalized owner/repo#n identity. A value that identifies " +
    "no single GitHub issue or pull request is refused with `invalid_github_reference`; bare #n and other " +
    "GitHub hosts are not accepted.\n\n" +
    "`decisions` contains each matching record once, with uuid, title and directory-cached status (null where " +
    "absent). Archived records are omitted. Every live matching record is returned, without resolving a " +
    "topic's current answer. Order is title ascending under SQLite binary collation, then UUID ascending. " +
    "There is no pagination or truncation; an empty array means no indexed live decision links this item, not " +
    "proof that the replica is complete.",
  edit_block:
    "Replace one block's text by diff-and-splice: only the characters that actually changed are touched, so a " +
    "concurrent human edit elsewhere in the block survives.\n\n" +
    "On a footnote, optional `label` changes its label with the same old_text/rev assertions; omission keeps it. " +
    "Invalid labels or label on another block refuse with `invalid_footnote_label` before writing. Newly written `[^label]` " +
    "becomes a reference only in regular-document paragraph, heading, list-item, quote or callout prose outside links and inline code. " +
    "Notes and decision answers keep it literal. See markdown for the complete footnote contract.\n\n" +
    "Editing a chart also returns a `chart` summary beside the block's id and rev, using the web's projection " +
    "of this replica's current document data. It reports status, counts and warnings; a ready line mapping " +
    "includes its first and last x, with no other record values. A bound scatter mapping reports recordCount " +
    "and plottedCount without record values, and warns when its group field has more than eight values. Warnings and summary failures never refuse " +
    "or roll back the edit, or change its durability result. See data for the full summary contract. " + viewFilterGuidance + categoryBarGuidance + dotGuidance +
    "Editing an ablauf or wireframe code block returns a `drawing` summary instead: `status` and the " +
    "diagnostics the web editor lists, advisory like the chart summary.\n\n" +
    "For an existing list item, optional `list` (`bullet`, `ordered`, `unchecked` or `checked`) and `indent` (integer 0–3) change " +
    "its style and depth in place, together with a text edit or alone. To re-indent without changing text, " +
    "pass the same read text as `old_text` and `new_text`, the read `rev`, and the new `indent`. " +
    "The same pattern with `list: \"checked\"` ticks an item (`- [x]`); `list: \"unchecked\"` unticks it (`- [ ]`). " +
    "Omitted list fields keep their existing values. The same old_text/rev assertions guard both text " +
    "and attribute changes in one write; failures change neither. The result returns the block's id and new " +
    "rev; get_doc reads the stored fields. Attribute-only changes keep the block id, text, inline formatting and comment threads, " +
    "and concurrent text edits from another replica survive the merge. These fields refuse on any " +
    "other block type; they do not convert blocks or move an item.\n\n" +
    "Bare web addresses newly written in prose become external links; unchanged plain addresses stay plain. " +
    "Existing links, document links and inline code are excluded. Other Markdown punctuation stays literal. " +
    "Marks anchor to positions in the block's text, not to the words they cover. A splice strictly inside unmarked text leaves existing marks — inline " +
    "formatting and annotation anchors alike — exactly where it was. A splice that touches a mark's edge " +
    "re-anchors it: rewrite a bolded term, or the separator between two marked ones, and the mark can open " +
    "mid-word, swallow the punctuation beside it, or spread over text nobody formatted. The marks survived; " +
    "the formatting is now wrong. get_doc's `inline` runs show where each mark now sits.\n\n" +
    "So edit a block that carries formatting only where the changed range lies strictly inside unmarked text. " +
    "For anything else — a marked span itself, or a range whose edges touch one — delete_block plus " +
    "insert_block writes plain text, losing the formatting instead of corrupting it. An open comment's last " +
    "anchor cannot be replaced this way: first resolve the thread or move its anchor with annotate. Check " +
    "the result with export_markdown, where a mark whose edges are whitespace, or that has swallowed a `, ` " +
    "or an ` and `, is the damage showing.\n\n" +
    "`open_thread_anchored` refuses before any write when the actual splice would remove every remaining " +
    "anchored character of an open thread. The failure names every affected thread by id and anchored text, " +
    "with `recoveryClass: \"manual\"`, `applied: false` and `partial: false`. Use annotate to resolve each " +
    "thread, or to move its anchor to a new range in this document, then retry. A surviving comment mark " +
    "anywhere in the document is enough, including another block, table cell, card part or Figma caption; " +
    "the recorded thread blockId does not limit this check. Resolved threads and already orphaned open " +
    "threads do not block. Survival follows the characters the splice keeps: changing `8s timeout` to " +
    "`10s timeout` keeps `s timeout` anchored. The check also covers table cells, rows/columns removed by " +
    "`table_mapping`, card parts and Figma captions. It sees this replica's state, so concurrent peer edits " +
    "can still remove a remaining anchor.\n\n" +
    "`old_text` and `new_text` are the block text get_doc returns. For a table this is GFM. " +
    "Optional `column_widths` sets one positive whole CSS pixel value or null per column of `new_text`; " +
    "null clears that width and omission keeps retained columns' widths, with new columns unsized. " +
    "Repeat `old_text` as `new_text` to change only widths, keeping cell text, formatting, comments and block/page rev. " +
    "Widths can accompany a cell or `table_mapping` edit in the same write. Invalid widths, unequal stored row lengths " +
    "or widths on another block type refuse with `invalid_column_widths` before writing. See markdown for sizing guidance. " +
    "Each GFM text must be " +
    "exactly one table, or `invalid_table` refuses the write. Alignment markers are accepted but not stored; " +
    "inline markdown writes cell formatting and escaped punctuation stays literal. Newly added cell document " +
    "targets must be known to this replica's directory or `doclink_target_not_known_locally` refuses before " +
    "writing. Existing targets in surviving cells remain editable. A table no-op keeps every stored character " +
    "and mark, including those GFM cannot express. Table edits splice only changed characters and mark keys " +
    "in changed cells. Without `table_mapping`, only a parsed no-op or exactly one positional cell change at " +
    "unchanged dimensions is accepted. Structural and multi-cell edits require `table_mapping`, including an " +
    "identity mapping for a positional batch; otherwise `table_mapping_required` refuses before any " +
    "mutation.\n\n" +
    "`table_mapping` applies only to tables and has both `rows` and `columns` arrays. Each new position names " +
    "its surviving old zero-based GFM projection index, or null for a new row or column; omitted old indices " +
    "are deleted. Rows include the header, and `rows[0]` must be 0. Array lengths must match the new table; " +
    "non-null indices must be safe non-negative integers in old bounds, unique and strictly increasing. Body " +
    "rows cannot reuse the header. If a retained ragged row selects only virtual empty padding, one fresh " +
    "empty cell keeps that row editable; other padding stays virtual. Reordering is not supported. Untouched " +
    "surviving shared cells keep their identity, formatting and delayed collaborator edits; null entries " +
    "create fresh shared cells. An explicit nonidentity mapping executes even when the GFM text is unchanged. " +
    "A semantically invalid mapping returns `invalid_table_mapping`; both mapping refusals have manual " +
    "recovery and `applied: false`, `partial: false`, `synced: false`. Stale assertions retain precedence and " +
    "invalid GFM remains `invalid_table`. Malformed input shapes are refused by the MCP input schema before " +
    "the handler. Previously accepted structural and multi-cell table calls must now supply mappings as part " +
    "of the coordinated table cutover. Cards take the canonical content between :::card and :::, with " +
    "inline Markdown in each prose part and one `button: [Text](destination)` header per button, after footer " +
    "in authored order. Each button's text is nonempty plain text; its destination is an https URL or " +
    "claude://code/new, claude-cli://open or codex://new, alone or followed by an opaque ?query. At most one " +
    "style word (outline/filled) and one color word (neutral/blue/green/violet) may follow the link in either " +
    "order; defaults are outline neutral. Canonical output puts style before color and omits default words. " +
    "Unknown or repeated appearance words, other trailing text and invalid links refuse with invalid_card " +
    "before writing. Repeated label, title or footer headers remain invalid. An edit splices " +
    "only changed parts, characters and mark keys; unchanged parts and comment anchors on unchanged " +
    "characters survive. Newly added document targets must be known locally; existing targets in a part " +
    "remain editable. Unchanged buttons keep their appearances and order during prose or other button edits; " +
    "removing a header line removes that button. The complete button list is one atomic synced value; concurrent " +
    "button edits may overwrite each other without mixing text and destinations. A card's rev includes every " +
    "button's text, destination, style, color and order, and prose formatting. Figma takes the content between :::figma and :::; " +
    "url, optional plain one-line title, optional whole-pixel height 240–960 and an inline-Markdown caption " +
    "after the first blank line. The markdown topic owns its accepted links and normalization. " +
    "Invalid content refuses with invalid_figma before writing. Header edits update only changed " +
    "URL, title or height attributes; caption edits splice changed characters and mark keys, preserving " +
    "unchanged marks and comment anchors. Newly added caption document targets must be known locally. " +
    "Figma revisions include caption formatting. Conversions to or from card or figma are refused. " +
    "Cards and Figma reject table_mapping. Other blocks use plain text with no markdown and reject " +
    "`table_mapping`. In other blocks, spliced-in text inherits the formatting of the character to its left, " +
    "and `rev` ignores marks. A table's `rev` includes its projected formatting. Inserting a read table's GFM " +
    "preserves representable cells and marks, subject to trimmed cell-edge whitespace and renderInline's " +
    "marked whitespace and meeting code-span limits; after one round trip the text is stable.\n\n" +
    "Pass the block's whole text as get_doc returns it as `old_text`, not a fragment, and preferably its `rev`, " +
    "to assert what you are editing. A mismatched asserted rev " +
    "refuses with `stale_block`. When the rev is current but `old_text` is wrong, the refusal is " +
    "`old_text_mismatch`; without a rev, a text mismatch remains `stale_block` because the server cannot tell " +
    "a bad argument from a stale read. If `old_text` is only part of the current block, the refusal says so " +
    "and requires the whole text. Both errors carry `currentText` and `currentRev` to re-diff against.\n\n" +
    "Scope of that guarantee, stated plainly: it is a check against THIS replica at the moment of the call. " +
    "There is no cross-replica compare-and-swap — an edit made elsewhere that has not reached this replica " +
    "yet cannot be detected, and the window widens the longer this server stays offline.",
  move_block:
    "Move the nonempty, ordered `block_ids` array directly after `after_block_id`, or to the top when " +
    "it is omitted or null. The blocks need not be adjacent; unselected blocks keep their relative order. " +
    "Place footnotes only among the notes ending the document, and body blocks before those notes; in a mixed selection put body blocks first. " +
    "`footnote_position` refuses before writing and names a valid `after_block_id`. Notes already stored elsewhere stay there unless moved. " +
    "Each moved block keeps its id, type, attributes, content, inline marks and rev. Comment anchors keep " +
    "their offsets, table coordinates or card/Figma part; threads, replies and resolution are unchanged. " +
    "A thread whose marks survive only outside its recorded block already resolves to the first marked " +
    "block in document order, so a reorder can change the blockId reported for that thread.\n\n" +
    "Unknown ids refuse with `block_not_found`; repeated ids with `duplicate_block_id`; an anchor in the " +
    "moved set with `move_target_in_selection`. Id refusals name the offending id. An open decision's " +
    "resulting answer must retain its supported shape or `decision_block_unsupported` or " +
    "`decision_answer_too_long` refuses. Archived documents and decided records refuse content writes. " +
    "These validation and content-lock refusals write nothing. A success returns `blocks` in requested order, each with id and rev, " +
    "and the shared write durability fields. It reaches peers as one document update. If the order already " +
    "holds, no block is recreated and no document update is written.\n\n" +
    "Concurrent-edit limit: moving copies the current blocks and deletes their old copies. An edit or a " +
    "new comment another replica makes to a moved block before receiving the move is dropped, including " +
    "offline edits synced later. A dropped new comment keeps its thread, with `range: null` in `get_doc` " +
    "and an orphaned comment in the web. The call first settles with the hub within its bounded budget, " +
    "so it carries edits the hub has already delivered to this replica; later edits are not detected, " +
    "reported or reapplied.",
  insert_block:
    "Insert the ordered, nonempty `blocks` array consecutively after `after_block_id`, or at the top " +
    "when it is omitted. Each entry has the shape of a `create_doc` seed plus optional table `column_widths`; a single block uses a " +
    "one-entry array. The answer's `blocks` lists the inserted blocks in order, each with id and rev. " +
    "Footnotes use `type: \"footnote\"`, required `label`, and prose `text` or `inline`. Place notes only among the notes ending " +
    "the document, and body blocks before those notes; mixed batches put body blocks first. `footnote_position` refuses with a valid " +
    "`after_block_id` and the first invalid `entry_index`. Writing `[^label]` in eligible prose creates a reference, or supply exactly " +
    "one reference in a run marked `footnoteRef: true`. Invalid labels and explicit runs refuse before any write. See markdown. " +
    "Each chart entry also has a `chart` summary of the web's projection of this replica's current data: " +
    "status, counts and warnings, plus first and last x for ready line mappings. Bound scatter mappings report " +
    "recordCount and plottedCount without record values, and warn when their group field has more than eight values. " +
    "It returns no other record values; " +
    "warnings and summary failures never refuse or roll back the batch or change its durability result. " +
    "See data for the summary fields. Each code entry in language ablauf or wireframe has a `drawing` " +
    "summary instead: `status` (`clean`, `warnings` or `errors`) and the diagnostics the web editor lists, " +
    "with their source lines. It never refuses or rolls back the batch. " +
    "Every entry is checked before the live write. A refusal retains its error code, gives the " +
    "1-based `entry_index` in both the message and structured detail, says what to do next and that " +
    "nothing was written. Call-level refusals, such as an unknown anchor or a content lock, have no " +
    "entry index and also write nothing. Decision answer limits are checked against each resulting " +
    "prefix, naming the first entry that breaks the shape. Success reaches peers as one document " +
    "update and moves the cursor once to the end of the last inserted block's stored text. Block types " +
    `are the closed set the schema owns — ${BLOCK_TYPES.join(", ")}. ` +
    "A list is a run of adjacent list-item blocks. Optional `list` is `bullet`, `ordered`, `unchecked` or `checked` (default " +
    "`bullet`), and `indent` is an integer 0–3 (default 0); both apply only to list-item blocks. " +
    "For example, `list: \"ordered\", indent: 2` creates a nested numbered item. Invalid values refuse " +
    "before writing. Use `unchecked` for `- [ ]` or `checked` for `- [x]` checklist items. Depth need not follow the preceding item's depth. " +
    "A table's `text` must be exactly one GFM table, or `invalid_table` refuses the write. " +
    "Size it immediately with `column_widths`: one positive whole CSS pixel value or null per column. " +
    "Null means unsized; omission creates all columns unsized. Invalid widths or widths on a non-table entry refuse " +
    "with `invalid_column_widths` and `entry_index`, writing nothing. See markdown for sizing guidance. " +
    "Rows and cells are stored structurally. Alignment markers are accepted but not stored. Inline markdown stores cell " +
    "formatting and escaped punctuation stays literal. Document-link targets must be known to this replica's " +
    "directory, otherwise `doclink_target_not_known_locally` refuses before any write. A card's text is the " +
    "content between lines exactly :::card and :::. Header keys are lowercase label, title, footer and button " +
    "in any order. Prose keys occur at most once; any number of button lines preserve authored order. " +
    "A nonempty title is required. Prose values are one-line inline Markdown after the colon and one optional " +
    "space, not YAML; quotes stay literal. Each button value contains exactly one `[Text](destination)` " +
    "link with nonempty plain text and an https URL or exactly claude://code/new, claude-cli://open or " +
    "codex://new, alone or followed by an opaque ?query. It accepts no formatting, document links or comments " +
    "in its text. At most one style (outline/filled) and one color (neutral/blue/green/violet) may follow the " +
    "link in either order; defaults are outline neutral, and all other trailing text is invalid. The first blank line ends the " +
    "header, and the remainder is one optional prose body. Parts keep table-cell inline marks. Missing " +
    "title, invalid buttons, unknown or duplicate prose keys and non-key header lines refuse with invalid_card and write nothing. " +
    "get_doc orders present prose keys label, title, footer, then buttons in authored order, a blank line and body. " +
    "Canonical buttons put style before color and omit outline and neutral. Export wraps that content " +
    "in :::card and :::, folds header newlines to spaces, omits empty keys and escapes prose/body lines " +
    "beginning :::. Invalid imports become plain paragraphs preserving all container text. " +
    "A figma block takes the :::figma body without delimiters: required url, optional plain one-line title " +
    "and whole-pixel height 240–960 (default 480), then a blank line and optional inline-Markdown caption. " +
    "Lowercase keys occur at most once; unknown, duplicate or non-key headers refuse. Accepted links are " +
    "HTTPS figma.com/www.figma.com design, file, proto, board, slides and community/file paths with one " +
    "key/id and optional name. Saving rebuilds https://www.figma.com with those path parts and only " +
    "node-id, starting-point-node-id and version-id; it drops other parameters and fragments. Unsupported " +
    "paths, missing url and invalid height refuse with invalid_figma before writing; a non-Figma URL " +
    "gives exactly: figma blocks take figma.com links only; use a plain link for other sites. get_doc returns " +
    "canonical text and derived kind, file, optional fileName and node; see markdown for their meaning. " +
    "Caption document links count toward backlinks and need locally known targets. Documents with figma " +
    "stay read-only in the web unsupported-block fallback, and these writes make no Figma request. " +
    "A terminal's text is a " +
    "transcript in which a line beginning `$ ` is a command typed out and every other line is output shown " +
    "whole — the format has no escape, so an output line that itself begins `$ ` cannot be written. A chart's " +
    "text is a JSON mapping. " + viewFilterGuidance + "For example " +
    "`{\"version\":1,\"type\":\"line\",\"collection\":\"observations\",\"x\":{\"field\":\"day\",\"type\":\"date\"}," +
    "\"y\":[{\"field\":\"count\"}]}`. It names top-level record fields: x type is number or date, " +
    "and y has one to eight numeric series. Optional y series type is line or bar, default line. " +
    "Each y series optionally accepts note, a literal top-level field name under the same rules as field. " +
    "A non-empty string note on a plotted point appears as a short, muted single-line label above it or outside its bar's end, " +
    "truncated with an ellipsis when long. Colliding notes are hidden; the native tooltip keeps their full text after all value lines, " +
    "in mapping order. Unusually long notes can be clipped by compact chart tooltips. " +
    "Absent, null, empty and non-string notes add nothing. Notes are plain text and never change values, " +
    "axes, legend entries, reference lines, diagnostics, the text alternative or mapping-write summaries. " +
    "A series note is invalid on x and in scatter, category-bar, dot and table mappings. " +
    "Bars-only charts keep top-level type line and draw grouped bars from zero. " +
    "In overlay, a mixed chart draws its bars behind its lines on a separate right-hand value axis. " +
    "Missing, null or wrong-type bar values draw no bar; missing affects only lines. Optional x and y labels, y units, title and " +
    "missing (gap or connect, default gap) control presentation. Optional layout is overlay or panels, default overlay. " +
    "panels draws one compact line or bar chart per y series in mapping order, in a responsive grid; each panel shows its label " +
    "and latest plotted value. Panels share the x range and share y ranges within each unit group. " +
    "Optional height is a whole number from 100 to 600 pixels. In overlay it sizes the drawing, including axes and legend, " +
    "excluding the caption row and notices; in panels it sizes each plot below its label and latest value. " +
    "Without height, overlay stays at 2:1 between 200 and 300 pixels, and each panel plot stays at 150 pixels. " +
    "layout and height are invalid for table mappings. Each y series optionally accepts range [min, max], exactly two finite numbers " +
    "with min lower than max, and reference, one finite number. In overlay, both apply to the series' left or right value axis. " +
    "In panels, range applies to the series' unit group and reference draws only on that series' own panel. " +
    "A range is a minimum span: the axis covers every declared range, and plotted or reference values outside it widen the axis. " +
    "A declared range replaces the zero-baseline rule for line-only axes and panel unit groups. " +
    "Axes and panel unit groups containing bars always include zero. A reference draws a horizontal line across the plot; " +
    "each distinct reference value appears once per axis or panel. A panel's reference value also widens its unit group's shared range. " +
    "For line mappings, range and reference are invalid on x; both are also invalid in table mappings. Optional limit is an integer of 1 or more " +
    "and selects the latest N records with a valid x in x-then-record-id order, still at most 5,000. " +
    categoryBarGuidance + dotGuidance +
    "A scatter plot uses type scatter, for example " +
    "`{\"version\":1,\"type\":\"scatter\",\"collection\":\"options\",\"x\":{\"field\":\"cost\",\"reference\":[25,50]}," +
    "\"y\":{\"field\":\"quality\",\"unit\":\"%\",\"lower\":\"quality_low\",\"upper\":\"quality_high\",\"range\":[0,100],\"reference\":80}," +
    "\"label\":\"name\",\"group\":\"tier\",\"diagonal\":true,\"details\":[{\"field\":\"source\",\"format\":\"link\"}]}`. " +
    "Both axes are numeric: each takes field and optional label, unit, range, reference, lower and upper. " +
    "The required label field uses table text-cell formatting; colliding on-plot labels are hidden. " +
    "A numeric bound on the correct side draws a whisker and widens the domain; absent or null bounds draw nothing, " +
    "and wrong-type or wrong-side bounds are omitted and counted. range remains a minimum span widened by points, bounds and references. " +
    "On each scatter axis, reference is one finite number or a list of up to 8 finite numbers; an empty list draws nothing. " +
    "Other values, non-number or non-finite entries and lists longer than 8 are invalid. " +
    "Each distinct reference draws one neutral dashed line across the plot, stronger than the grid: vertical for x, horizontal for y, " +
    "labelled on its own axis in that axis's tick number format and unit. References widen their own axis with or without range. " +
    "Line, category-bar and dot series still accept only one finite reference number. " +
    "Optional top-level diagonal is true or false; false behaves like an absent key, and other values are invalid. " +
    "With true, an unlabelled neutral dashed line follows x = y through the plotted area wherever the axis ranges overlap, " +
    "without changing either range. References and the diagonal add no legend entry or selection target and do not change " +
    "point labels, the text alternative, diagnostics or mapping-write summaries. " +
    "Optional group assigns up to eight values distinct colour and shape pairs with a legend; points without a value are neutral. " +
    "More than eight values makes every point neutral and adds a warning naming the group field. " +
    "Optional details accepts at most eight table-column mappings. Optional title and height behave as for a line overlay. " +
    "layout, limit, missing and unknown keys are invalid for scatter. Each schema-valid record with numeric x and y " +
    "draws one unconnected point; no values are coerced, aggregated or calculated. At most 5,000 points appear in record-id order, " +
    "with shown/total counts when capped and omissions counted by reason. Every point can be selected by click, tap or keyboard, " +
    "including points with identical coordinates. Other plot clicks and Open chart source open the source in editable and read-only documents. " +
    "Selection details show label, mapped group, x and y with labels, units and stored bounds inline, then details fields in mapping order, " +
    "using table-cell formatting and links. At narrow widths details sit below the plot. Selection is never saved, follows its record through " +
    "data updates, clears when no longer plotted, and resets on a mapping edit, remount or reload. " +
    "A data table also uses a chart block, " +
    "for example `{\"version\":1,\"type\":\"table\",\"collection\":\"observations\",\"columns\":[{\"field\":\"day\",\"format\":\"date\"}," +
    "{\"field\":\"count\",\"label\":\"Count\",\"format\":\"number\",\"bar\":true}],\"sort\":{\"field\":\"day\",\"direction\":\"desc\"}}`. " +
    "Its one to thirty ordered columns name fields, optional labels and formats text (default), number, date or link. " +
    "Only number accepts unit (a suffix) and decimals (an integer from zero to ten). " +
    "Only table columns with format number accept bar: true, or {\"max\":N} whose only key is max and whose N is a finite number greater than zero. " +
    "False, null, empty objects, nonpositive maxima, extra keys, other formats and scatter details are invalid. " +
    "A bar sits beside the unchanged formatted number and scales from zero to the largest absolute numeric value among the shown rows; " +
    "limit and live updates can change the scale, but header sorting cannot. max fixes that scale, clipping larger magnitudes to a full bar " +
    "without changing their number. If any shown value is negative, all bars share a middle zero line, with negatives left and positives right; " +
    "otherwise zero is at the left edge. Absent, null and invalid values keep their markers without bars, and zero has no visible bar. " +
    "Screen readers and copied text get only the number. " +
    "Optional table-level shade, for example {\"fields\":[\"error_a\",\"error_b\"],\"better\":\"lower\"}, has exactly two keys: " +
    "fields, a non-empty list of distinct field names, and better, lower or higher. Each field must be displayed by at least one column, " +
    "and every column displaying it must have format number and no bar. Missing or unknown shade keys, empty or duplicate fields, " +
    "undisplayed fields, non-number or bar columns, and other better values make the mapping invalid. " +
    "Selected columns share one scale from the lowest to highest numeric value among the shown rows. " +
    "With better lower, the lowest value is faintest and the highest strongest; better higher reverses that. " +
    "Both themes use one hue, with every number readable and equal values shaded equally. " +
    "limit and live updates can change the scale, but header sorting cannot. " +
    "Absent, null and invalid values keep their markers without shade; unlisted columns stay unchanged. " +
    "Shading never changes a value, its text or its sort order. Screen readers and copied text get only the number. Optional title " +
    "supplies only the table's accessible name, and sort (one column field, direction asc or desc) orders rows. " +
    "Optional limit is an integer of 1 or more and shows only the first N valid rows in sort order " +
    "(record-id order without sort). Without limit, every valid record appears in one continuous native table, " +
    "with Generated from document data · read-only below it. Limited rows remain one continuous table, " +
    "with no pager or page state; when limit hides rows, the footnote includes shown and total valid-record counts. " +
    "Open table source appears on hover or keyboard focus and stays reachable without hover. " +
    "Existing pageSize values remain accepted as integers from one to one hundred for compatibility and never affect display; " +
    "omit pageSize from new mappings. For line, category-bar, dot and table views, limit has no upper bound of its own. Records hidden by " +
    "the author limit are not omissions. When it hides line-chart records, a muted note shows the latest shown and " +
    "total valid-x counts; when it hides nothing, no count appears. The chart's 5,000 cap retains its existing " +
    "notice and diagnostics when N exceeds 5,000. update_data recomputes a limited window without changing its source. " +
    "Unknown mapping keys and options are invalid. All views only " +
    "read their document's collection and never write collection records; use update_data to write records. Invalid mappings stay " +
    "editable source and show a problem message. Every block has one text an agent can edit.",
  set_metadata:
    "Update one or more of `title`, `description`, `tldr`, `tags`, curated `links`, `code_check`, decision `discussion`, " +
    "and a memory's `agent`, `repository`, `runtime`, `os` and `session` scope " +
    "together. At least one " +
    "must be named, and undeclared fields are refused. Each field keeps its own type and limit; a field " +
    "refusal writes none of the named fields and adds `field` to its existing error. Document-level " +
    "refusals keep their usual shape.\n\n" +
    "Only memories accept scope fields. Agent names are lowercase free text without surrounding " +
    "whitespace; repositories use owner/name and normalize to lowercase. Runtime is claude or codex; os is linux, macos or windows; session is headless or interactive. Unlisted write values refuse with the field and allowed values. A blank string or null clears each scope; " +
    "omitting it keeps the value. Malformed scope or scope on another kind refuses before any field is written. " +
    "The next get_memories and get_doc on this replica show the new scope.\n\n" +
    "On a regular document, `code_check: {repository, commit, result, rev, paths?}` records the latest comparison " +
    "with code for one repository. Repository is owner/name, case-insensitive; commit is a full 40- or " +
    "64-character hexadecimal Git commit hash, normalized to lowercase. Results are matches (the page agrees " +
    "with that commit), ahead (intended behavior not yet " +
    "delivered there) and drift (unintended disagreement). Only that repository's entry is replaced; " +
    "other repositories remain and concurrent writes for different repositories survive synchronization. " +
    "Read the page with get_doc and compare its content with code; `rev` must be that page-level revision and must still match this replica when recording. A missing or stale rev refuses the entire call. Read the page again with get_doc and compare it again before recording; do not just resend with a new rev. " +
    "Optional `paths` contains 1–20 literal repo-relative files or folders looked at, each at most 200 characters: no leading /, .. segment or glob characters (* ? [ ] { }); trailing / marks a folder. Duplicates are removed. Paths are hints, not a complete dependency list, and unchanged paths do not prove the page is still right. " +
    "The writing replica sets checked_at to the current UTC time; callers do not supply it. Invalid " +
    "repository, commit, result, rev or paths values and any decision-record code_check write refuse with " +
    "`field: \"code_check\"`, preserving every field in the call. Entries live only in metadata: " +
    "content edits and other metadata writes leave them unchanged, and Markdown export omits them. " +
    "get_doc returns the entries, or []; list_docs does not return them. Earlier entries and older clients can omit rev and paths; those entries still return without the missing fields. No removal or check history is provided.\n\n" +
    "A title is replaced wholesale without changing the document UUID, so links, backlinks and annotations " +
    "survive a rename. A decision topic has one title, stored on its first record; a rename through any " +
    "record renames the topic by writing only that first record. Successors take the topic's title. " +
    "Title and description are trimmed and cannot be empty or cleared; replace a " +
    "description you dislike with a better one. The directory caches both and follows in the same call, " +
    "so list_docs and search answer with their new values; backlinks also returns the description.\n\n" +
    "The person-facing TL;DR is independent of the agent-facing description. Empty, whitespace-only and " +
    "overlong TL;DR values are refused; use null to clear it. A person can deliberately remove a regular " +
    "page's TL;DR through the web menu; MCP cannot set that mark. On a marked page, non-null `tldr` " +
    "without `tldr_opt_in: true` refuses with `tldr_opted_out` and `field: \"tldr\"`, writing nothing. " +
    "Pass `tldr_opt_in: true` with a non-null `tldr` to write the summary and lift the mark. The flag " +
    "requires a non-null `tldr` in the same call, even when false; on an unmarked page it adds no effect. " +
    "`tldr: null` alone preserves the mark. Summary text takes precedence over the mark, including " +
    "concurrent and older-client writes. Only get_doc reports the mark as `tldrOptOut: true`. " +
    "On an open decision, non-null tldr refuses with " +
    "decision_tldr_unsupported; null is accepted. Decisions have no TL;DR and return tldr: null. Decision answer guidance is in " +
    "[Decision records](uberblick://help/decisions). Their " +
    "directory answerPreview derives from the first answer paragraph/list. It is distinct from " +
    "recorded `answer: {who, when, where}` attribution. get_doc page decisions are marked related or linked. " +
    "Ordinary document stubs, search and Markdown do not carry TL;DR.\n\n" +
    "Tags replace existing-tag assignments with catalog ids or names; name matching ignores case and names resolve to canonical ids " +
    "before storage. References awaiting a catalog entry remain stored and hidden. Confirmed-deleted references are removed only during a later permitted document write. " +
    "Invalid values produce `invalid_tag_assignment` with `field: \"tags\"` before the document, " +
    "directory or index changes.\n\n" +
    "Links replace the curated UUID array and update backlinks. A newly added target unknown to this " +
    "replica's directory produces `doclink_target_not_known_locally` with `field: \"links\"`; archived " +
    "targets are accepted and an existing curated target can be retained unchanged. Passing get_doc's " +
    "effective links back stores derived related-page, supersedes and discussion UUIDs in the curated array too; " +
    "get_doc " +
    "deduplicates the resulting edges. Empty arrays clear existing tags or curated links.\n\n" +
    "An open decision accepts `discussion` as a live, locally readable regular document UUID, " +
    "or null to clear it. Create or reuse the RFC first as an ordinary regular document. " +
    "A decision target refuses with `discussion_not_regular_document`; archived, unknown and unhydrated " +
    "targets refuse with `doc_archived`, `doc_not_found` and `doc_not_hydrated`, each naming field discussion. " +
    "Rejected or withdrawn records and non-decision documents refuse with `discussion_not_writable` and " +
    "`field: \"discussion\"`. The reference is fixed once the record leaves open. Changing or clearing " +
    "it never creates a document, tags or edits the RFC or related page, or changes approvalFingerprint " +
    "or approvalChanged. It is distinct from curated links and recorded answer attribution.\n\n" +
    "A decided record refuses tldr or discussion with `decision_read_only` and the refused field, " +
    "but accepts title, description, tags and links. Title-only renames preserve answer approval, including " +
    "an existing changed-after-approval warning. An archived document refuses every metadata field. A success " +
    "returns uuid and the descriptive metadata fields, including unchanged values and " +
    "code_check for regular documents or discussion for decision records, plus shared write durability and " +
    "applicable description or tag hints; it carries no `tldrHint`.",
  archive_doc:
    "Hide a document: tombstones its directory stub, so it leaves list_docs and the search index. This is not " +
    "erasure and not a delete. Every block, mark and annotation stays exactly where it was: get_doc still " +
    "serves the document by uuid, and list_docs with `include_deleted: true` still lists it, flagged " +
    "`deleted`. For a decision UUID it always archives the whole topic, including records previously " +
    "archived individually in the web. No MCP argument archives one record. delete_doc permanently removes " +
    "an archived regular document or one record of an archived topic. The first record goes only with the whole " +
    "topic: pass `topic: true` with its topic UUID or any record UUID to delete every record. A record that joined " +
    "after archiving cannot be deleted alone until you restore the topic with restore_doc and archive it again; " +
    "or delete the whole topic with `topic: true`.\n\n" +
    "It also leaves the sidebar, because it is unpinned: a document that has left every other listing is not " +
    "an entry point. The unpin is unconditional — it does not first look for a pin, and it hides every pin " +
    "this replica can see — so `unpinned` says what the call asserted, not that a pin was found: it is true " +
    "whenever the archive completed. It is not a cross-replica lock over pinning, any more than the tombstone " +
    "is over writing: a pin made elsewhere that this replica has not received can still merge in behind the " +
    "archive and leave the document archived AND pinned. get_sidebar is where you see that — such a pin lists " +
    "with `status: \"archived\"` — and unpin_doc is what removes it. restore_doc does NOT put a pin back — " +
    "pin_doc is how a restored document becomes an entry point again, and it still wins over this unpin.\n\n" +
    "So this call always writes two independently persisted rooms — the directory and the sidebar. If the " +
    "local update log refuses the unpin, the call fails with `persistence_failed` carrying the `uuid`, the " +
    "rooms already `completed`, the `failed` room, `rolledBack: false` and a recovery line — never as a " +
    "completed archive.\n\n" +
    "`indexed` says this replica's search index has dropped the document. Dropping it needs only its uuid, so " +
    "unlike restore_doc this does not depend on holding the document — it is false only if the index write " +
    "itself failed, and then the document stays queued and a later call retries it. The archive itself is " +
    "unaffected either way: `applied` is the durable half.",
  delete_doc:
    "Permanently remove an archived regular document's content, comments, structured data and history. " +
    "For an archived decision topic, omit topic or pass false to delete only the addressed record; its other " +
    "records keep their content, comments and history. The first record can go only with the whole topic: " +
    "without `topic: true` it refuses with decision_delete_unsupported, even when it is the only record left. " +
    "A record that joined after archiving has a live own entry and also refuses with decision_delete_unsupported. " +
    "Restore the topic with restore_doc and archive it again with archive_doc, then delete the record; or delete " +
    "the whole topic with `topic: true`. " +
    "Pass `topic: true` with the topic UUID or any record UUID to delete every record, including records " +
    "archived on their own before the topic. " +
    "Archive the whole topic first: a live document or topic refuses with doc_not_archived, even when the " +
    "addressed record was archived on its own. These refusals write nothing. A repeated deletion refuses with doc_deleted.\n\n" +
    "MCP archive_doc always archives the whole topic; it never archives one record. After one record is deleted, " +
    "the topic resolves from its remaining records, and its successors supersede its predecessors. " +
    "Only permanent UUID deletion evidence remains in the directory, plus a deleted record's topic and " +
    "predecessor references and its own archive flag when present. The mark wins over concurrent or offline restores, " +
    "renames, retags and stub repair. A missing directory entry never authorizes removing a copy. Hubs purge " +
    "the room and refuse all later connections and updates; replicas remove stored and in-memory copies when " +
    "they learn the mark or receive the deleted-room refusal, without an authentication error.\n\n" +
    "Deleted UUIDs never appear in discovery, search or sidebar results, including include_deleted listings. " +
    "Reads, writes and newly added references refuse with doc_deleted. Other documents keep their stored links. " +
    "The result reports uuid, title, records listing every deleted UUID, deleted: true and independent directory/sidebar durability. " +
    "The hub, clients and web app must use the same sync protocol. Freed SQLite pages and earlier backups are not overwritten.",
  restore_doc:
    "Remove one archive layer. In an archived decision topic this restores the topic and the records archived " +
    "with it, leaving records archived individually beforehand unchanged. In a live topic it restores the " +
    "addressed record. A repeated call can therefore remove the next layer. `archived` reports whether the " +
    "addressed answer remains archived; `records` names those affected by this call. No sidebar pins return.\n\n" +
    "A restored document returns to the default list_docs listing unless it is a " +
    "decision, returns to matching filtered listings either way, and returns to the search index, with the " +
    "title and tags the directory recorded for it. It does NOT return to the sidebar: archive_doc unpinned " +
    "it, and putting an entry point back is pin_doc's deliberate act, not a side effect of restoring. The " +
    "counterpart to archive_doc, and the sanctioned way back — a rename or a retag from a replica that has " +
    "seen the archive deliberately cannot revive a document. Restoring a regular document that is not archived leaves its " +
    "archive state alone, but is not quite a no-op: the directory entry is a cache of the document's own " +
    "metadata, and this trues it up, so a stub that had drifted is repaired in passing.\n\n" +
    "Check `indexed`. It is true when this replica holds the document itself and has just re-derived its " +
    "search rows — the usual case. It is false in two: when this replica knows the document only from the " +
    "directory, and when the index write was refused. Either way the restore is real, replicates, and shows " +
    "immediately in the list_docs collection that includes its kind, except for individual record archives " +
    "left in place. SEARCH ON THIS REPLICA will not find a restored but unindexed " +
    "document yet — it catches up when the content arrives or on a later call, whichever was missing. " +
    "Offline, content arriving means the hub coming back.",
  delete_block:
    "Remove the block only if no open comment thread would lose its last anchored character anywhere in " +
    "the document. `open_thread_anchored` refuses without writing and names every affected thread by id and " +
    "anchored text, with `recoveryClass: \"manual\"`, `applied: false` and `partial: false`. Either resolve " +
    "each thread with annotate, or move its anchor with annotate to another block, then retry. Threads " +
    "already orphaned or resolved never block. A surviving comment mark in any block, table cell, card " +
    "part or Figma caption suffices, even outside the thread's recorded blockId. The check uses this " +
    "replica's state; a concurrent peer edit can still remove a remaining anchor.",
  annotate:
    "Open an annotation thread over a range of a block's text, or — with `thread_id` — add a comment to an " +
    "open thread and optionally resolve it permanently. To continue after resolution, start a new thread; " +
    "it may cover resolved text. In that same update, every overlapped resolved thread loses all its marks " +
    "in the document and keeps its comments and resolved state with range null. The range is anchored by a formatting mark on the " +
    "text itself, so it follows surviving characters through edits, splits and re-types. To move an existing " +
    "thread's anchor, supply `thread_id` together with a complete target range. In one document update, " +
    "the move removes every old comment mark for that thread in every block, marks the new range, changes " +
    "its recorded blockId and appends `text` as a reply. It preserves the id and earlier replies, " +
    "and works on already orphaned open threads. In every answer, as in get_doc, `blockId` names the block containing " +
    "the resolved range: the recorded block while marked, otherwise the first marked visible block in document " +
    "order. An orphan keeps its recorded blockId and has a null range.\n\n" +
    "For a table, supply `row` and `column`: zero-based GFM projection indices with the header as row 0, the " +
    "same indices as `table_mapping`. `start` and `end` count the cell's displayed characters, without inline " +
    "Markdown syntax or escapes, including stored cell-edge whitespace. Canonical GFM `text` preserves that " +
    "whitespace and adds one padding space on either side: remove exactly that padding before decoding the " +
    "cell's inline syntax, rather than trimming it. Offsets are clamped to the cell's text. The returned " +
    "range adds `row` and `column`, recomputed as cells move; it is null when orphaned. Coordinates on a " +
    "non-table block, missing coordinates or a cell outside the projection refuse with `annotation_cell` " +
    "before anything is written. Empty ranges and ranges overlapping an open thread refuse with " +
    "`annotation_range`, naming the open thread and leaving resolved anchors intact. A move also refuses " +
    "overlap with resolved threads; moving onto the thread's own current anchor is allowed. Unknown thread ids refuse " +
    "with `thread_not_found`. Invalid move targets leave the old anchor, replies and thread unchanged. " +
    "Card comments are opened in the web editor; opening or moving into a card refuses with annotation_card. " +
    "Existing card ranges name label, title, body or footer in part. Opening or moving into a Figma caption " +
    "refuses with annotation_figma. Existing Figma ranges name part caption and measure caption characters. " +
    "Open card and Figma threads can receive replies and resolution, or move to prose or a table cell.\n\n" +
    "Five shapes, and a call is exactly one: open with `block_id`, `start` and `end`; reply with `thread_id` " +
    "and no range fields; or move with `thread_id`, `block_id`, `start` and `end`. Range targets require all " +
    "three range fields, plus `row` and `column` for a table cell. Incomplete ranges refuse at the input " +
    "boundary before writing. These three modes require `text` and accept optional `author`. Only a reply may " +
    "carry `resolved: true`, resolving in the same update as the reply. `resolved: false` refuses with " +
    "`resolution_final`, even on an open thread. Replies and moves on resolved threads refuse with " +
    "`thread_resolved`: This conversation was resolved. Start a new comment to continue. These refusals " +
    "have recoveryClass manual and write nothing. Opening and moving forbid `resolved`.\n\n" +
    "Edit with `{uuid, action: \"edit\", thread_id, comment_id, text}`; no author, range fields or resolved " +
    "is accepted. Use the stable comment id from get_doc or annotate, never a reader index. Your own " +
    "comments have a stored account matching this MCP session's workspace sign-in GitHub username, " +
    "ignoring case. That includes comments an agent wrote and comments the person wrote by hand on " +
    "that account. An edit replaces the text in place at any time, even after replies, and no earlier " +
    "version is kept. It preserves id, position, author, account, agent, kind and createdAt; editing a " +
    "hand-written comment adds no agent mark. The last edit time is recorded in editedAt, returned only " +
    "on edited comments by annotate and get_doc, and read by the web's (edited) marker. Replies made " +
    "concurrently survive in their converged order. Concurrent edits keep the latest edit.\n\n" +
    "Editing refuses without writing for a signed-out or local session (account_required), a comment " +
    "without an account (comment_account_missing), someone else's comment (comment_not_owned), text " +
    "empty after trimming (empty_text), or a resolved thread (thread_resolved). Each returns " +
    "comment_edit_refused, recoveryClass manual, reason and a recovery sentence naming it. Unknown " +
    "thread or comment ids use thread_not_found or comment_not_found with reread recovery. Archived " +
    "documents keep doc_archived. Success returns the updated annotation, applied, synced and hub. " +
    "Decided decision records remain commentable. An offline edit can reach a thread resolved meanwhile, " +
    "and a GitHub handle rename leaves comments under the old handle uneditable.\n\n" +
    "Delete permanently with `{uuid, action: \"delete\", thread_id, comment_id}`; no text, author, range " +
    "fields or resolved is accepted. Every comment in get_doc and annotate carries the stable `id` to use " +
    "as comment_id. Your own comments have a stored account matching this MCP session's workspace sign-in's " +
    "GitHub username, ignoring case, including comments an agent wrote on that account. Comments without " +
    "an account cannot be deleted. A reply delete removes only that reply. Deleting the opening comment " +
    "removes the whole thread and all its marks, only while every reply is yours. There is no undo. " +
    "A concurrent reply, resolution or move is dropped when the whole thread is removed; a concurrent " +
    "edit of the same deleted reply can survive and be deleted again.\n\n" +
    "Deletion refuses without writing for a signed-out or local session, someone else's comment, a " +
    "comment without an account, a resolved thread, or an opening comment with another account's reply " +
    "or a reply without an account. These refusals return comment_delete_refused, recoveryClass manual " +
    "and a recovery sentence naming the reason. Unknown thread or comment ids use thread_not_found or " +
    "comment_not_found with reread recovery. Archived documents keep doc_archived. Success returns " +
    "applied, synced and hub, with removed: comment or thread; a reply delete also returns the remaining " +
    "annotation. No notification is sent.",
  link_range:
    "Turn a range of a block's text into an inline reference to another document. The range's own characters " +
    "are the label — this tool writes a mark and never a character, so the block's `text` and `rev` come back " +
    "exactly as get_doc gave them. `annotate` anchors a comment to a range the same way; this is that " +
    "operation with a document uuid instead of a thread.\n\n" +
    "`link_range` counts as a block write: a decided decision record refuses it with `decision_read_only`, " +
    "even though its text and rev do not change.\n\n" +
    "`start` and `end` are character offsets into the block's text, and `rev` is REQUIRED: offsets mean " +
    "nothing without the text they were measured against. A stale `rev` refuses with `stale_block`, carrying " +
    "`currentText` and `currentRev` to re-measure against. Indices are clamped to the text and swapped if " +
    "reversed; a range that clamps to nothing is refused.\n\n" +
    "A range that is already a reference is RETARGETED. A range that is already an external link is refused — " +
    "one range cannot be both — and so are source blocks, tables, cards and figma. Write card and Figma caption links as inline " +
    "Markdown through insert_block or edit_block. The answer carries the target's current `title` for information; the label in the document is the " +
    "text you linked, and it does not follow a later rename.\n\n" +
    "The target must be a document this replica's directory knows, or the call refuses with " +
    "`doclink_target_not_known_locally` and writes nothing. An archived target is accepted.\n\n" +
    "The edge shows up in backlinks without touching `meta.links`, which stays the curated doc-level list set_metadata owns.",
  sync_status:
    "What this replica holds and what the hub has acknowledged.\n\n" +
    "`hub.status: connecting` means the first hub connection is still pending and no attempt has failed. " +
    "Changes are saved on this computer and sync once the connection opens; nothing needs repeating. " +
    "A failed first attempt immediately reports `hub-down`; a first attempt still pending after 30 seconds " +
    "also reports `hub-down`. Both keep `hub.recoveryClass: retry`. " +
    "`hub-down`, a retryable connection or renewal failure, differs from `auth-failed`, an " +
    "authentication problem that needs human action. `disabled` means sync is disabled, so this server is " +
    "local-only. `local` means a local workspace whose hub runs only while `ub open` does: changes are saved " +
    "on this computer, nothing needs retrying, and `ub open` syncs them as it starts. Every hub reading carries `hub.recoveryClass`: `retry` means a missing room can still arrive as " +
    "the connection recovers; `manual` means a person must act before sync can resume. This also applies to " +
    "shared-secret readings. `hub.authRecovery`, when present on `auth-failed`, distinguishes " +
    "`sign-in-required`, `no-workspace-access`, `credential-store` and `renewal-unavailable`; `hub.reason` " +
    "gives the needed action. `update-required` is the third kind: this replica and the hub speak different " +
    "sync protocol versions, so the hub refuses the connection outright. `hub.protocolVersion` is this " +
    "replica's and `hub.hubProtocolVersion` the hub's, and `hub.reason` says which side is older; nothing " +
    "syncs until that side is updated, and no amount of waiting changes it. Every tool still works locally " +
    "throughout.\n\n" +
    "`caughtUp` is the one field to check before reporting work as delivered: true when the replica is " +
    "connected, has no pending room or attach drain, and every attached room is acknowledged. A local " +
    "workspace is caught up once its writes are saved, because every replica on this computer shares one " +
    "log. The counters below explain a false.\n\n" +
    "The two counts here are in different units, so they are not expected to agree. `unsyncedChanges` counts " +
    "ROOMS, not updates: the rooms holding local changes the hub has not acknowledged, the ones " +
    "`pendingRooms` names. It is read from the durable pending set, so it survives a restart and is non-zero " +
    "in local-only mode: work that never left this machine is unsynced, whether or not a connection was ever " +
    "attempted. A local workspace reports no pending rooms, `inFlightUpdates` 0 and `lastSync` null, as `ub " +
    "status` does. `inFlightUpdates` counts provider SYNC MESSAGES awaiting acknowledgement on the current " +
    "connection, which is not a count of Yjs updates: the provider merges a batch of updates into one " +
    "message, counts a message before it goes out, and resets the backlog to the single sync-handshake " +
    "message on every reconnect — so it can read 1 for a whole document's worth of unsent work. It is in " +
    "memory and resets with the connection. The web client's status line shows the same counter for the room " +
    "it has open, labelled `N sync messages unacked`.\n\n" +
    "`lastSync` is the stored time this machine last found its full replica caught up: connected to the hub, " +
    "no pending room or attach drain, and every attached room acknowledged with no unapplied database " +
    "changes. It is UTC ISO 8601 to the second, or null when no time is stored. It records acknowledgement by " +
    "the hub, not storage there. Each process records it after settling, at most once every five seconds; `ub " +
    "open` also checks while idle. The value never moves backwards across processes.\n\n" +
    "`rooms[].synced` and `unsyncedChanges: 0` report hub acknowledgement under the tool-contracts durability contract.\n\n" +
    "`persistence` is null unless an update failed to reach the log, in which case ordinary replica tools " +
    "refuse to serve until the server is restarted.",
};
