# Changelog

User-visible changes in each release of the `ub` client and the hub, newest
first. The first paragraph of each release is its summary; uberblick.ai shows
the five newest. Upgrade steps appear only when a release needs more than
updating the client and the hub.

## v0.4.22 — 2026-12-28

Security fixes for computers with more than one user account: `ub open` keeps its one-time address private, and a client checks that a local hub is really yours before sending it anything. Update the client on such computers soon.

### Fixed

- `ub open` no longer passes its one-time address to the browser as a program argument, where other accounts on the computer could read it. It opens a private page that only you can read instead. If it cannot write that page safely, it opens nothing, and you open the printed address yourself (#2790).
- A client sends nothing to a program on the local hub's port until that program proves it holds this computer's secret. `ub status`, `ub doctor` and `ub open` name a program that cannot (#2790).

### Upgrade

After updating the client, restart any `ub open` that is still running. Updated clients refuse an older one until it restarts.

## v0.4.21 — 2026-12-22

A calmer page frame: a narrower sidebar with its open and close button outside it, and steadier reading in document history.

### Improved

- The button that opens and closes the sidebar sits at the start of the page's first row, in the same place whether the sidebar is open or hidden. On narrow windows, Comments with its count moves to the end of that row (#2778).
- The sidebar is narrower, which leaves more room for the page (#2779).

### Fixed

- Switching Collapse unchanged in document history keeps the row you are reading in place while the other rows move, including when charts and drawings further down are still loading (#2785).
- Pressing Home right after focusing the editor keeps the caret at the start of the document, so what you type next goes there (#2789).

## v0.4.20 — 2026-12-10

Agent memories you can trace: tools that write memories and nothing else, scope by runtime, operating system and session, the source and last confirmation of each memory, and a review state people set. Archives also hold against concurrent edits from other copies.

### Added

- `save_memory` and `archive_memory` save and archive memories and nothing else, so a role can be allowed to keep memories without being able to change other pages. A retried call with the same operation id returns its first result instead of writing again, and saving points out similar existing memories (#2753).
- Memories can be scoped to a `runtime`, an `os` and a `session` as well as an agent and a repository, and `get_memories` filters by them (#2757).
- Each memory records who last changed it, as the issue, pull request or run the caller names, and when an agent last confirmed that it still holds. Archiving a memory records its source too (#2758).
- People can mark a memory reviewed in the web app and see what changed since. A memory is New, Reviewed, Changed since review, or Due again 90 days after its review. The Memories tab can list the memories awaiting review, and agents read each memory's state through MCP but cannot set it (#2764).

### Fixed

- An archived document stays archived when another copy renames, retags, redescribes or repairs it at the same time without having seen the archive. Archives made by clients older than this release keep their previous behaviour (#2771).
- Two `ub workspace create` runs at the same time both succeed, instead of one giving up on the configuration lock. Removing or uninstalling during a create refuses and names the create (#2768).

## v0.4.19 — 2026-11-27

Agent memories get their own kind, a Memories tab and a `get_memories` index, and pages gain footnotes, data values inside sentences and more chart and table views.

### Added

- Agent memories: a document kind of their own, which can name one agent and one repository. A memory keeps that scope through sync, history, archive and restore. Clients from before this release read and edit memories as ordinary pages without losing their scope (#2739).
- `get_memories` gives an agent the memories for its agent name and repository, plus the general ones, in one call. `create_doc` and `set_metadata` write memories and their scope, and `list_docs` and `search` keep memories apart from regular pages (#2740).
- A Memories tab in All documents, after Decisions. Each memory row shows its agent, or All agents, and its repository; an open memory shows them above its title (#2741).
- Footnotes: numbered references and notes that survive Markdown import and export and MCP reads and writes (#2723). In the web app, notes link back to each reference, following one opens folded sections, and `[^` adds a footnote in one Undo step (#2724).
- Values from document data inside sentences with `:value{…}`. They are formatted like table cells, redraw live, and select, move and delete as one unit (#2729).
- Dot and dumbbell plots over named categories (#2712).
- Bar and dot charts can colour their categories by a `group` field, with a group legend (#2714).
- Data tables can shade number cells as a heat map on one shared scale (#2715).
- Scatter plots can draw reference lines on either axis and an x = y diagonal (#2716).
- Charts and data tables can show only the records of a collection that match a `filter` (#2717).

### Improved

- MCP decisions help explains status changes and re-approval (#2736).

### Fixed

- Reference lines stay visible across the bars of category bar charts, in both orientations (#2738).
- Commenting on a chart's source names category bar charts "Bar chart N" and dot plots "Dot plot N" instead of "Line chart N" (#2738).

## v0.4.18 — 2026-11-15

Charts, tables and Markdown: bar charts over named categories, notes on line-chart points, in-cell bars in data tables, checklists people and agents can tick, and web addresses that become links as you write.

### Added

- Bar charts over named categories, stacked or grouped, vertical or horizontal, with the table's sorting and first-N limits. Tooltips, bar selection and a keyboard selector show each category's full value (#2697).
- Line-chart series can carry a `note` per point. Notes appear as short muted labels beside the point and in full in its tooltip; on iPad, tapping an annotated point shows its tooltip (#2699).
- Number columns in data tables can show in-cell bars, scaled to the visible rows or to a fixed maximum. The exact number stays readable beside the bar (#2700).
- Checklists: items with a checkbox that people tick by click, tap or Cmd+Enter (Ctrl+Enter off Apple keyboards), each tick its own Undo step. Checklists survive Markdown import and export at any depth, agents read and tick them through MCP, and checkboxes stay disabled for readers who can't edit (#2708, #2709).
- The hub logs a `hub.metrics` line about once a minute with connections, loaded rooms, event-loop delay, write time, database size and each workspace's stored bytes and document count (#2702).

### Improved

- Bare `http(s)://`, `www.` and `<https://…>` addresses become links when typed, pasted, imported from Markdown or written through MCP. Addresses already stored stay as they are, and the conversion has its own web Undo step (#2701).
- MCP decision help asks for answers that stay true when vendors, versions and fallbacks change (#2704).

## v0.4.17 — 2026-11-08

Easier hub setup, with a Tailscale option and independent hubs on one machine. New workspaces start with Writing pages, and GitHub links show the live state of their issue or pull request.

### Added

- GitHub pills in the editor, comments and history show the item's live state through icon, colour and label. `ub open` reads it with your GitHub credentials, which never enter document content (#2679).
- Pills fall back to the last state seen in the workspace, with its age on hover. Your own fresh reading takes precedence, and the shared state stays out of pages and history (#2685).
- Every new workspace includes Writing pages. `ub workspace create --no-starters` leaves out the other starter pages and the sidebar group (#2642, #2680).
- Delete one record from an archived decision topic through MCP or the web banner, keeping the topic and its other records. A topic's first record still goes only with the whole topic (#2592).
- `ub-hub workspace-admin add` restores a workspace admin from the hub's host, replacing device-code admin setup. Each use is logged, and the role shows as "added on the host" in Members (#2637).
- Fresh Linux terminal hub installs offer Tailscale HTTPS when Tailscale is running. Only an explicit yes selects it (#2678).

### Improved

- Hub setup in a terminal asks for any unset route, port and release, and Enter accepts the default shown (#2682).
- Ablauf playback uses always-visible controls and ablauf's own viewer, and drawings can fill the column (#2666).
- `ub workspace ls`, `ub member ls` and `ub member rm` work as aliases, and workspace help and results are consistent (#2649).
- `ub workspace promote` prints less and counts documents correctly (#2683).
- `+ New page` and `+ New group` stay dim in the sidebar until hover or focus (#2673).
- `edit_block` refusals explain when `old_text` is only part of a block (#2639).
- **Experimental:** hosted MCP refuses excess load with `503` and `Retry-After`, closes idle sessions, and enforces read-only tokens on every writing call (#2593, #2667).

### Fixed

- Hubs on one machine no longer collide: each new hub directory gets its own Compose project, updates keep existing projects and volumes, and overlapping ports name the other deployment (#2677).
- Long sidebar group names no longer stretch rows in All documents (#2670).
- Folds open with their full animation on iPad (#2626).

## v0.4.16 — 2026-11-05

Security audit fixes: the hub protects decision records from deletion and keeps their history, and signing out everywhere now ends browser sessions. Also new: rendered ablauf drawings for agents, `ub uninstall`, and an experimental hosted MCP endpoint.

### Added

- Decision records have document history like any other page: browse revisions, compare and name them. Restoring follows the usual edit rules, so a decided answer stays read-only (#2614).
- `render_block` returns an ablauf drawing as a PNG or SVG, so agents can check what they drew (#2602).
- `ub uninstall` removes the Homebrew install after showing what's at risk in local workspace copies. Deleting local data is an explicit choice, refused while `ub open` is using it (#2605).
- **Experimental:** hosted MCP, which stays off unless an operator sets `HUB_PUBLIC_URL`. It isn't ready for real use: connections don't sync on a released deployment yet, and it can change in any release. Hubs that enable it show the workspace's URL in Workspace > General and `ub status`, and `ub mcp install --remote` registers it (#2594, #2596, #2599, #2604, #2616).

### Improved

- `ub auth logout --all-devices` also ends the account's hub browser sessions. If that can't be confirmed, the login stays and the command reports it (#2586).
- Ablauf drawings stay whole and still until you press Play, instead of starting as they scroll into view (#2585).
- MCP answers report `connecting` while the first hub connection is still pending, and say changes are saved and will sync, so agents don't repeat their writes (#2581).
- The new-version banner in `ub open` is easier to read, with real command chips (#2584).
- `ub workspace list` is sorted by name (#2607).
- Hub release images pin their upstream images by digest (#2588).
- Hub logs record which member delivered a revision with an unknown author (#2590).
- Operator log commands include the `mcp` service (#2620).
- MCP help explains toggle headings (#2611).

### Fixed

- The hub deletes a decision record only with its whole archived topic, and a rewritten directory entry can no longer delete a live page or another topic's record. Existing deletions stay in force after upgrading (#2615).
- Selecting by dragging across a side-by-side comparison keeps the selection when you release (#2601).
- Long guidance titles stay on one bounded line in MCP startup instructions (#2587).

## v0.4.15 — 2026-11-02

Decision history that shows why each record exists, steadier keyboard movement past unsupported blocks, cleaner toggle headings, and hub downloads pinned to their attested images.

### Improved

- A decision topic's history shows each record's description as its second line instead of the start of its answer. Alter decision starts a successor without its predecessor's description (#2577).
- `create_doc` states when a decision record is warranted and what its answer holds. MCP help teaches ablauf sequence diagrams and names the visual blocks where agents start reading (#2562, #2564, #2565).
- Toggle headings keep their disclosure button clear of the text, with a larger touch target on iPad (#2568).
- Downloaded hub Compose files pin `hub` and `hub-web` to the attested images of their release; deployment settings cannot change them (#2580).

### Fixed

- Arrow keys step reliably past unsupported blocks in Chromium (#2578).

## v0.4.14 — 2026-11-02

Edit and settle open decision records in the web, playable ablauf drawings, a standalone Docker hub installer, and pages that stay editable beside blocks this version cannot show.

### Added

- Edit an open decision record's answer in place, including open proposals, and settle it from its state pill with Decide, Reject or Withdraw. Settled answers stay read-only (#2555, #2558).
- Ablauf drawings with a `play` section show Play in their toolbar and play once as they scroll into view. Ablauf 0.3.0 (#2556, #2557).
- `setup-hub.sh` installs a standalone Docker hub: it checks the route, stages one release, keeps private settings, backs up a running hub before changing releases and prints claim instructions (#2530).

### Improved

- A page containing a block this version cannot show stays editable. Each unsupported block appears as a read-only placeholder and is preserved unchanged (#2506).

## v0.4.13 — 2026-10-30

Approve agents in the browser and manage them in Devices, final comment resolution, and hardened OAuth.

### Added

- Approve or deny an agent's access request on the hub's connect page after GitHub sign-in, with read-only access by default (#2490).
- Hosted agent grants appear in Devices with their client name, workspace and scope; revoking one ends its access (#2480).
- New workspaces get a `technical-reference` seed tag, and seed tags come with descriptions (#2501).

### Improved

- Resolving a comment is final: resolved conversations take no replies and cannot reopen, and a new comment can take over a resolved highlight (#2485).
- OAuth refresh tokens rotate on every use, and reusing a spent token revokes the grant (#2496).
- The hub fetches OAuth client metadata documents through an SSRF guard (#2486).

### Fixed

- History's ‹ button opens the newest revision even while the first history list is still loading (#2500).
- A page keeps its content-preserving fallback when its editor is replaced mid-render (#2495).

## v0.4.12 — 2026-10-29

Downloaded document history for offline reading and local comparisons, history sessions and an Inline view, divider blocks, labelled scatter plots, and more control over comments and this computer's workspace copies.

### Added

- Web and MCP read history downloaded on this computer, including offline. One background refresher per workspace maintains the shared cache while connected (#2403, #2443, #2447, #2450, #2469).
- Compare a downloaded revision with this computer's current title, blocks and data. Refresh updates the comparison, and Back to now keeps unsynced edits and unsent comments (#2481).
- Divider blocks in the editor and MCP, with thematic-break and setext-heading Markdown support (#2454, #2466).
- Labelled scatter plots with stored uncertainty ranges, colour and shape groups, selected-point details and keyboard selection (#2456).
- `ub workspace detach <id|prefix>` makes this computer's hub workspace copy local, preserving its documents, settings and pending edits while leaving the hub and other computers unchanged (#2457).
- Find pages and decisions by code-block language through MCP, document-list search and the command palette (#2437).
- Public-client OAuth authorization-code exchange through the hub's `POST /oauth/token` endpoint (#2479).

### Improved

- Nearby revisions form history sessions with their authors, time span and named states; a session compares its changes together (#2468).
- Switch history comparisons between Split and Inline, with the choice remembered across documents and visits (#2430).
- Delete your own comments in the web app or through MCP, and edit your own comments through MCP `annotate`. Comments from other MCP clients are identified as agents (#2472, #2475, #2476).
- The document header identifies local-only workspaces (#2471).
- MCP reads expose prose formatting and table column widths, table writes can set those widths, and drawing-source writes return advisory diagnostics without rejecting the source (#2449, #2470).

### Fixed

- Markdown beginning with a divider is no longer mistaken for frontmatter unless the complete frontmatter shape is valid (#2454).
- Large history word comparisons use bounded work and retain shared beginnings and ends when a stretch cannot be resolved (#2431).
- Concurrent history refreshes keep downloaded catalogs and snapshots consistent (#2469).
- macOS role selection and Figma control focus are more reliable (#2421).
- Unknown MCP tag filters offer read recovery, and `get_doc` help agrees with its read contract (#2449, #2467).

## v0.4.11 — 2026-10-27

Callout blocks, clearer comments and mentions, more useful history comparisons, wireframe.md 0.3.2, and fixes that keep local replicas and everyday editing reliable.

### Added

- Callout blocks with GitHub alert Markdown, light and dark rendering, a variant/icon menu and MCP authoring help (#2327, #2328, #2329, #2341).
- Wireframe.md 0.3.2: folds, compact list items, overview rulers and disabled buttons, with updated MCP authoring help; sized pages, browser/window frames, tabs and switches also fit inside the document column (#2304, #2306, #2400).
- Edit your own comments. Comment cards gain roomier spacing, account avatars, agent attribution, inline Markdown and GitHub link pills; people and documents share the @ mention picker (#2372, #2374, #2376, #2389, #2348).
- Set a chart's height in its mapping or resize it in the editor. MCP source writes report what the chart mapping will draw (#2386, #2388).
- MCP tools to create tags and explicitly edit their usage descriptions, and valid-argument lists when a tool refuses an unknown argument (#2368, #2315).
- A banner in `ub open` when a newer Uberblick version is available, larger terminal sign-in approval codes, and `ub workspace rm` as an alias for `remove` (#2397, #2390, #2177).
- Build-provenance attestations for Homebrew payloads and hub images, with verified draft-first release publishing (#2312, #2313).

### Improved

- Workspace members can see this computer’s workspace-file size and save a computer-local history-retention preference in General settings (#2395).
- Named history compares the states between named anchors; document writers can rename or remove revision names, and open readers learn when names change (#2330, #2344, #2345).
- History shows recognizable edit sources, keeps continuously edited revisions open, and explains table comparisons where only column widths changed (#2347, #2346, #2331).
- History restoration sits on the version it restores, including the named Before state; drawings retain zoom and position while comparing versions (#2317, #2326, #2314).

### Fixed

- A brief SQLite write lock from another process now waits instead of quarantining the local replica (#2394).
- Edits inside a commented range keep its anchor contiguous rather than splitting the comment (#2371).
- History folds retain the reader's place and row alignment through drawing layout and motion; change-navigation controls and the sticky header stay clear (#2309, #2336, #2363, #2366, #2369, #2305).
- Read-only JSON comparison panes recover from IME composition input without changing the stored document (#2334).
- Figma caption line breaks survive editing, and code-caption aliases have recognizable names (#2367).
- Decision answer times stay accurate across MCP and web, with decision attribution shown in history (#2303, #2301).

## v0.4.10 — 2026-10-24

Document history on team hubs (browse every revision, compare it side by side, name reviewed states, restore an earlier version and link to any view), sync protocol 8 with permanent deletion of archived decision topics, JSON trees, and an emoji and icon picker.

### Breaking

- Sync protocol 8. The hub and every client move together: upgrade the hub to 0.4.10 and run `brew upgrade uberblick` (or `ub update`) on every computer and agent host, then restart MCP servers and `ub open` and reload open tabs. A 0.4.9 client and a 0.4.10 hub refuse each other with "update required", whichever side is older; edits made in the meantime wait and sync after the update. Nobody signs in again (#2170).

### Added

- Document history on team hubs. ‹ and › in the status line open the newest revision and step through older ones; the sidebar turns into a History list grouped by day, with author, surface and time, an All / Named filter and Back to now. The newest entry reads "Current version" (#2164, #2222, #2235).
- Each revision is compared side by side with the one before it: Before on the left, After on the right, changed words marked, added and removed blocks opposite a hatched gap. Collapse unchanged folds the runs nobody touched, Previous and Next change jump between edits, and an overview ruler maps the whole comparison (#2224, #2225, #2226).
- Name a reviewed state ("Reviewed by legal"), then compare with Changes since this name. Only the person who named a revision renames or removes the name (#2183, #2223).
- Restore this version brings a document's title, blocks and data back to an earlier revision as a new revision on top. History stays intact, comments and tags stay put, and restoring refuses if the document changed since you opened history (#2286).
- Every history view has its own address, so a link keeps pointing at the same revisions, and Back and Forward retrace your steps. A revision still open for edits can change until it closes; a closed one always shows the same content (#2289).
- MCP reads and names history: `list_revisions`, `get_revision`, `name_revision`, `restore_revision`, and `get_data` at a revision (#2165, #2183, #2286).
- Permanently delete an archived decision topic with all its records: Delete topic… on the archived banner, or MCP `delete_doc({uuid, topic: true})`. Single records still can't be deleted on their own (#2170).
- Code blocks in the `json-tree` language draw as a foldable JSON tree, with a full-screen viewer that searches keys and values. In history, a changed JSON tree is compared row by row with moves and type changes marked (#2236, #2237, #2238, #2240).
- Typing a colon and two letters opens a picker of matching emoji and Uberblick icons (#2156).
- A decision record can relate to more than one page (#2169).
- After a search finds nothing, the MCP server asks whether to create the missing page instead of guessing (#2176).
- MCP help has a wireframe topic (#2210).
- Hub images are published for both amd64 and arm64 (#2173).

### Changed

- Decision records keep no revision history: the hub stops recording it, and decision topics show no history controls (#2250, #2291).
- Workspace settings shows tags in a simpler list, with descriptions edited in place (#2163).
- MCP writes no longer wait on reading tag guidance; the startup orientation points agents to it instead (#2175).
- MCP answers are shorter: block writes return ids and revs, pinning returns the pin rather than the whole sidebar, decision records aren't repeated, and the text copy is compact JSON. Tool descriptions are plain sentences with details in help (#2178, #2180, #2210).
- Alter decision keeps its reasoning out of the recorded answer (#2171).
- Inline Ablauf diagrams sit centered in the text column (#2174).
- The Members role picker matches the inputs around it (#2184).

### Fixed

- MCP advertises flat tool schemas, so clients such as Codex see every field (#2207).
- On a local-only workspace, MCP reports the hub as local instead of down, and listings say when they are complete (#2179).
- MCP timestamps are ISO UTC and revision output fields are stable (#2167, #2213).

## v0.4.9 — 2026-10-22

Sync protocol 7, tag descriptions with Delete in place of Retire, sections that fold under toggle headings, deleting an archived document from its banner, and quieter table controls.

### Breaking

- Sync protocol 7. The hub and every client move together: upgrade the hub to 0.4.9 and run `brew upgrade uberblick` (or `ub update`) on every computer and agent host, then restart MCP servers and `ub open` and reload open tabs. A 0.4.8 client is refused with "update required" until it updates, and its edits made in the meantime sync afterwards with their author unknown. Nobody signs in again (#2128).
- Workspace tags are deleted instead of retired. Workspace settings offers Delete, with a confirmation, in place of Retire and Restore, and tags retired before this release become deleted. Creating a deleted tag's name again makes a new tag; documents that carried the old one do not pick it up (#2131).

### Added

- Tags carry an optional one-line description, up to 300 characters. MCP `list_tags` returns it (#2131).
- Headings fold: a toggle heading collapses the section under it (#2121, #2130).
- An archived document's banner offers Delete…, with a confirmation. Links to a deleted document stay in place, muted and struck through (#2150).
- Table controls appear on hover, with one right-click menu and column drag to reorder (#2037).
- Ablauf diagrams and Figma embeds render without a frame, fit the page and open in a fullscreen viewer (#2065, #2069).
- MCP inserts an ordered batch of blocks in one call, all or nothing (#2064).
- MCP moves blocks while keeping their identities and comment anchors (#2122). It protects the anchors of open comments and can move an anchor (#2067).
- The MCP server opens with a short orientation (search the corpus before changing anything, ask when a request conflicts with a decision in force) and help topics an agent can act on (#2105).

### Changed

- Inline code renders at 0.85 of the surrounding text, so its box sits inside the line (#2140).
- MCP `list_docs` returns only discovery fields; read a document with `get_doc` (#2100).
- The comment rail, MCP and Markdown export resolve comment anchors the same way (#2097).
- Code-check details live in Sync details, and outdated checks are marked (#2085).
- Archived pills look the same everywhere, and several web controls are tidied (#2079).
- The starter workspace spells the product name Uberblick (#2068).

### Fixed

- A client confirms an apparent credential expiry by trying to renew before it signs out (#2073).
- MCP tolerates Figma links it cannot read and explains refused resources (#2075).
- Unicode line and paragraph separators survive in container headers (#2072).
- A browser tab that is already open shows later settings refusals (#2081).
- Browser input races and the iPad action target (#2083).
- Member logins are treated as display data everywhere (#2127).
- `ub` picks an unrecorded local replica from `UB_WORKSPACE_ID` (#2082).

## v0.4.8 — 2026-10-20

Ablauf diagrams drawn in the editor, an Alter decision dialog on decision topics, and a hub that runs and updates with plain Docker Compose from release downloads, replacing `ub hub`.

### Breaking

- `ub hub` is removed. A hub it deployed switches to the release's Compose files; see REMOTE.md, "Move an existing release deployment to downloaded files" (#1994).

### Added

- Ablauf fences render as diagrams inline in the editor, in the host's colours (#1985, #1995).
- Decision topics offer an Alter decision dialog with a rich answer editor (#1989, #1992).
- Each hub release publishes `compose.yml`, `remote.env.example`, `remote.https.yml` and `remote.tailscale.yml` as release downloads (#1993).
- Charts draw series as grouped bars or behind lines, take series axis ranges and reference lines, and colour a sole series' axis numbers to match it (#1965, #1975, #1984).
- Curated inline icons render from literal shortcode text in prose and card labels (#1974).
- MCP writes nested and ordered list items (#1968).
- `ub status` shows the client and hub versions together (#1962).
- The document sync details compare the page with its code checks (#2002).
- The web app, hub and uberblick.ai have the ub favicon and app icons (#1958).

### Changed

- Hub images back up the database before a newer release opens it, refuse a database written by a newer release, and declare container health (#1990).
- Web document search matches word fragments (#1945).
- Tag names are accepted in any case when created in the web app and when selected over MCP (#1973).
- Every record in a decision topic carries the topic's one title, and decision history uses simpler indicators (#1997, #1998).
- Notifications use Sonner's standard behaviour (#1952).
- Table keyboard shortcuts are removed (#1950).
- GitHub pills show the link cursor on hover (#1967).

## v0.4.7 — 2026-10-19

`ub workspace fork`, device credentials that expire after 30 days and renew on their own, table columns resized by dragging, one `ub status` report for workspace and sync, and hub admins appointed by the host operator.

### Breaking

- Device-created signing keys replace earlier HMAC credentials, which the upgraded
  hub revokes. Update the hub and every client to the matching protocol together,
  then run `ub auth login <hub-origin>` again on every computer and unattended
  agent host. Restart MCP servers and `ub open`, and reload host-served pages.
  See the [device-created-key upgrade procedure](https://github.com/uberblick-ai/uberblick-2/blob/v0.4.7/REMOTE.md#upgrade-an-existing-deployment-to-device-created-keys) (#1918).
- `ub workspace member add` asks for confirmation; pass `--yes` to grant without a terminal (#1943).

### Added

- `ub workspace fork` copies the selected workspace into an independent local workspace (#1941).
- Ordinary table columns resize by dragging (#1925).
- Hub operators appoint hub admins with `ub-hub hub-admin add` on the host (#1919).
- Document sync activity shows as an expanding green ring (#1884).
- Copy link sits beside the document actions (#1927).

### Changed

- `ub status` reports workspace and sync together, and `ub workspace list` aligns its columns (#1940, #1942, #1944).
- Workspace settings are separate from personal settings (#1937).
- Permanent deletion on the hub archives first, and `ub open` uses launch-session tokens (#1948).
- Restoring a hub database reports the access changes it makes (#1932).
- Workspaces with unrecorded replicas are usable locally (#1938).
- Code-check-only writes leave a document's edited time unchanged (#1926).
- Device credentials expire after 30 days, and clients renew them after 15 (#1929).
- A project binding that would move an existing replica to another hub is refused (#1909).

### Fixed

- Device signing keys stay off the hub and credential reuse is detected (#1918).
- Replayed or long-lived management request proofs are refused (#1915).
- Hub WebSocket messages, room admission and library logs are bounded (#1922).
- Large directory updates no longer do quadratic lookup work (#1914).
- Malformed synced document IDs are skipped and room identity is preserved (#1910).

## v0.4.6 — 2026-10-18

A search-first command palette, local workspace removal, notices of recent device sign-ins, and a hub that authenticates each room before any sync traffic.

### Breaking

- Clients refuse unencrypted connections to hubs that are not on loopback (#1901).

### Added

- A search-first command palette for the workspace (#1874).
- `ub workspace remove` removes a local workspace; MCP refuses writes to it afterwards (#1849).
- `ub status` and `ub open` tell you about recent device sign-ins (#1904).

### Changed

- All documents switches types with tabs and keeps search and filters in one row; decision rows stay on one line with a stage pill (#1819, #1827).
- The decision topic page and page decisions are more compact (#1821, #1848).
- The "On this page" outline is removed (#1818).
- Document actions, tag trigger, table headers, page insets and surfaces are more compact and consistent (#1875, #1876, #1877, #1878, #1880).

### Fixed

- The hub authenticates each room before clients apply or send sync traffic (#1900).
- Settings sync requires workspace-admin authority (#1882).
- Hub sign-in starts and public account lookups are bounded (#1903).
- Web dependency security advisories are resolved (#1829).

## v0.4.5 — 2026-10-16

Mermaid blocks removed, one Content-Security-Policy for the web app, Figma titles before the viewer loads, quiet `ub open` output with `--verbose`, simpler member management.

### Breaking

- Mermaid blocks and their renderer are removed (#1815).

### Added

- Live Figma blocks with bounded viewers and caption editing; titles and private-file placeholders show before a viewer loads (#1783, #1806).
- `ub open --verbose` prints hub, sync and startup details; normal output stays short (#1813).
- A card can be removed from its hover controls (#1811).
- The hub image ships `ub-hub` operator commands (#1711).
- Archived documents can be deleted permanently across hubs and replicas (#1779).
- Decision topic titles are editable without losing answer approval (#1792).

### Changed

- The web app enforces one shared Content-Security-Policy (#1816).
- Member management saves a role as soon as it is picked (#1803).
- Settings are grouped by Workspace, User and Hub, with a concise Workspace General page (#1799, #1800).
- A quieter document header with a sync dot and revision, neutral ink for badges and links, one type scale, unified block frames, and calmer dialogs and toasts (#1746, #1749, #1750, #1752, #1790, #1791).
- The sidebar leads with documents, shows the workspace name and location, and reports sync problems in its footer (#1748, #1787).
- Decision history is a compact timeline, and the selected record's RFC shows below its answer (#1784, #1794).
- TL;DR is a neutral index card, and the Contents pill becomes an On this page row (#1797, #1804).

## v0.4.4 — 2026-10-14

Hub administration with workspace suspension, decision topics with current answers and history, GitHub links as compact pills, Mermaid diagrams, and sortable data tables.

### Added

- Hub administration; new workspace promotions require it, and admins can suspend and restore workspaces (#1641, #1659).
- When no hub admin exists, the hub appoints the oldest workspace member (#1729).
- Decision topics show current answers with selectable history, one row per topic with a state filter, and related Decisions below regular pages (#1632, #1647, #1648).
- GitHub issue and pull request links show as compact editor pills with the right icon (#1681, #1683, #1727).
- Mermaid blocks render as diagrams (#1642).
- Generated data tables sort through their column headers, and table columns move left or right from the column menu (#1615, #1699).
- Card blocks take several styled link buttons (#1639, #1661).
- `ub data get` and `ub data update` read and write document data from files (#1644).
- MCP finds documents with unresolved comment threads (#1706).

### Changed

- Search matches any word, ranks titles higher and shows current record states (#1665).
- Figma references are normalized in Markdown and MCP (#1660).
- Hub sign-in uses a separate GitHub browser session (#1685).
- `ub auth status` checks current hub authority (#1697).
- The requirement lifecycle is removed from documents (#1651).

## v0.4.3 — 2026-10-12

Native card blocks in the editor and over MCP, line chart panels, decisions with short answers and RFC discussions over MCP, table columns deleted from a top-edge menu.

### Added

- Native prose card blocks in the editor and over MCP (#1622).
- Opt-in panels for line charts, and record limits for charts and data tables (#1598, #1623).
- Decision records take short answers and connect RFC discussions through MCP (#1628, #1629).
- Table columns are deleted from a top-edge menu, and document typeahead works in editable table cells (#1625, #1626).
- Wireframe code blocks show live previews (#1602, #1611).
- `ub hub` manages a local Docker hub deployment (#1600).

### Changed

- One presence avatar per agent session (#1599).
- `ub doctor` distinguishes the web server from the local hub (#1616).

## v0.4.2 — 2026-10-11

The corpus stays in step with merged code without erasing intent; the MCP docs explain when a decision record is useful.

### Breaking

- `ub mcp install` requires a client and supports Claude and Codex only (#1538, #1543).
- The `mcp` command group drops `--project` (#1550).
- `ub open` rejects the hidden `--browser` flag (#1558).
- MCP's six metadata setters are replaced by `set_metadata` (#1513).

### Added

- MCP explains when a decision record is useful (#1604).
- Your devices lists registered hostnames (#1533).
- The presence name defaults to your git name and is editable (#1567).
- `ub update` shows Homebrew versions and restart guidance (#1568).

### Changed

- `ub status` shows the short sync report, and `ub workspace list` shows the recorded hub or local (#1520, #1532).
- `ub doctor` names the workspace, the account, recorded hub connection failures and one-line fixes (#1525, #1526).
- The client checks the hub's sync protocol before GitHub sign-in (#1586).
- Workspace promotion requires sign-in (#1537).

### Fixed

- MCP reports the installed release identity and sanitizes resource and persistence failures (#1516, #1518).
- `ub auth logout` escapes control characters in usernames (#1522).
- Group actions and pins are sized for coarse pointers (#1487).

## v0.4.1 — 2026-10-09

The client and the hub Docker image released together.

### Breaking

- `ub init` and `ub env` are removed; `ub workspace create` and `ub open` set up local secrets (#1458, #1470).
- `ub update` and `ub open` drop the checkout install mode (#1388).

### Added

- The client and the hub image are released together at one version (#1478).
- Documents own validated data, served through dedicated MCP tools, with live line chart blocks and generated data tables (#1421, #1425, #1432, #1463, #1476).
- MCP help resources and `get_help` (#1457).
- TL;DR summaries are editable inline (#1445).
- Code block headers have a searchable language dropdown (#1427).
- Tables get quiet insertion controls on their borders, row menus, and rows reordered from their handles (#1382, #1396, #1449).
- Comment threads on table cell text (#1378).
- `ub open` switches between this machine's workspaces and manages workspace access (#1316, #1384).
- `ub status` shows this machine's last hub sync, and `ub workspace status` reports the workspace (#1362, #1409).

### Changed

- Shared transient and sticky notifications for copy and settings feedback (#1461, #1493).
- Onboarding output is shorter and shows state-aware next actions (#1406).
- Line charts get calendar ticks, axes labelled at plotted observations, and non-negative axes that start at zero (#1469, #1481, #1502).

### Fixed

- Document controls, sidebar navigation and the Threads close button are usable on iPad (#1480, #1490, #1492).
- Departed agents' avatars stay with their edit cursors (#1488).
- Table revisions update on nested edits, and short generated values stay on one line (#1482, #1500).

## v0.4.0 — 2026-10-06

`ub doctor` reports seven setup checks with fixes, workspace members managed from the CLI, document links and inline Markdown in table cells, and `ub open` on port 13379.

### Breaking

- `ub open` defaults to port 13379 (#1321).
- The source-checkout hub deployment stack is removed (#1357).

### Added

- `ub workspace member` adds members, lists them, changes roles and removes access (#1317).
- Document links and inline Markdown render in table cells, and selected text in one cell formats with the usual popup (#1328, #1348).
- `ub status` shows the stored GitHub account (#1360).

### Changed

- `ub doctor` is observational, reports seven setup checks, and warns about unreachable hubs with fixes (#1350, #1353).
- `ub auth logout` and a replacement login revoke the device, issued credentials name their workspaces, and `ub auth status` explains missing workspace access (#1331, #1334, #1343).
- `ub workspace list` shows local workspace names (#1315).
- Decided decision records are read-only in the web editor (#1319).

### Fixed

- Inline Markdown marks apply after opening punctuation (#1322).

## v0.3.0 — 2026-10-05

Local workspaces promoted to a hub, projects bound to explicit workspaces and hubs, released Docker hubs with optional Tailscale, and editable structured table cells.

### Added

- `ub workspace create` makes a local workspace and `ub workspace promote` moves it to a hub, open to current workspace members (#1270, #1273).
- Projects and MCP entries bind to explicit workspaces and hubs; `.uberblick.json` picks the workspace for the MCP server (#1269).
- Released Docker hubs run with optional Tailscale (#1259).
- Authenticated member and device management on the hub, and direct workspace grants to confirmed GitHub accounts (#1255, #1309).
- Structured table cells are edited directly (#1214).

### Changed

- `ub auth login` opens the GitHub approval page (#1313).
- Remote hub visitors are guided through claiming and local access (#1256).

## v0.2.9 — 2026-10-04

GitHub sign-in with revocable device credentials, hub-owned memberships and roles, hubs released as Docker images, named workspaces, and touch-ready editor controls.

### Breaking

- Remote hubs and clients switch to device credentials. Before switching either
  side, configure GitHub sign-in, run host-only first-admin setup for each existing
  workspace while retaining its UUID, and run `ub auth login <hub-origin>` on every
  computer and unattended agent host. Update the hub and all clients to the matching
  protocol together, restart MCP servers and `ub open`, and reload host-served pages.
  See the [device-credential upgrade procedure](https://github.com/uberblick-ai/uberblick-2/blob/v0.2.9/REMOTE.md#upgrade-an-existing-deployment-to-device-credentials) (#1220).

### Added

- `ub auth login`, `ub auth status` and `ub auth logout` sign in to remote hubs with the GitHub device flow (#1128, #1130).
- Hub-owned device credentials that renew for current memberships, and hub-owned workspace memberships and roles (#1107, #1125, #1159, #1166).
- A hub operator establishes a workspace's first admin, and fresh hubs are initialized and claimed through CLI login (#1129, #1209).
- The hub is released as immutable Docker images (#1177).
- Workspaces are named and renamed in settings (#1122).
- Homebrew installs on Linux x86_64 (#1043).
- `ub open` serves local-only workspaces (#1163).

### Changed

- Editor insertion and selection controls work on touch, with native editor keys and accessible caret menus (#1116, #1127, #1198).
- The sidebar uses a standard header for workspace switching, drags rows directly, animates collapse, and becomes a modal drawer below 1280px (#1046, #1113, #1124, #1164).
- Archive confirmation uses an alert dialog (#1187).
- Decided decision records are read-only over MCP, and records are indexed by linked GitHub issue or pull request (#1175, #1186).

### Fixed

- Document menu states and rendered text contrast (#1126).
- External editor links open while keeping the selection (#1118).
- IME composition in comment and group-name fields (#1117).

## v0.2.0 — 2026-10-01

Agent delivery moves out of `ub` into ub-agents.

### Breaking

- `ub agents` and `ub launch` are removed (#1011).
- The ablauf integration is removed; mermaid blocks show their source again (#1013).

## v0.1.1 — 2026-09-25

A remote join retries its first connection.

### Fixed

- The initial remote join connection is retried once (#998).

## v0.1.0 — 2026-09-13

The first release: a local-first, CRDT-backed document system that agents read and write over MCP and people edit in the browser.

### Added

- Yjs documents synced through a Hocuspocus hub with SQLite persistence.
- An MCP server with a local SQLite mirror, full-text search, tags and backlinks.
- A Tiptap web editor served by `ub open`.
- The `ub` CLI: `ub init`, `ub status`, `ub doctor`, `ub mcp serve` and `ub mcp install`, `ub remote init`, `ub remote join` and `ub remote update`, `ub workspace list` and `ub workspace use`, and `ub update`.
