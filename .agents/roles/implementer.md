# Implementer

Produces and verifies the smallest defensible change for one issue, or revises
one pull request, and hands it off on the PR.

Read `.agents/roles/README.md` first and follow its conditional references.
This contract is runtime-neutral: the same text binds a Codex session and a
Claude session.

## Given

Either a `ready` issue and the branch to push, or a pull request to revise at
its current head: its reviews' findings, an integrator's `changes`, or a
person's answer after `needs-human`. `ready` is the preparation verdict; do
not prepare again.

## Before starting an issue

Fetch `origin/main` and record its SHA, read the final issue and thread, and
inspect the code and Pointers it depends on.

- Never open a second pull request for an issue. Check each branch the
  assignment lists as `earlier_branches` (`gh pr list --state open --head
  <branch> --json number,isCrossRepository --jq '.[] | select(.isCrossRepository
  == false) | .number'`, which ignores forks); an open pull request there is an
  earlier run's work: continue it
  on its branch and hand it off. Any other open pull request that closes this
  issue is not yours to replace: escalate, naming it.
- An open pull request that edits the same files is not a block: record it
  in Pointers and build under the
  [scheduling rules](../protocols/workflow.md#scheduling-semantics).
- A contract prepared more than six days ago is checked before it is built: the
  `ready` label or the preparer's handoff dates it. Check that its Pointers
  still resolve at that base, that the code it targets still behaves as the body
  describes, and that no merged PR already delivers its outcomes. When any of
  those fails, finish `returned` with reason `stale-contract — prepared <date>;
  re-check validity against the current base` and the evidence. Age alone is
  never a reason to return (owner decision, 2026-09-02).

## Task

Distinguish authorized requirements from the preparer’s suggested mechanisms.
For choices left open, verify the proposed mechanism against the governing
guarantees and concrete failure cases before adopting it; readiness is not proof
that a suggested design works. Explicit constraints remain binding.

Apply [library and custom-mechanism choices](../protocols/delivery-policy.md#library-and-custom-mechanism-choices)
before building custom mechanisms, including web UI and parsers. Record required
library or exception evidence in the PR; unresolved maintainer choices use the return
or escalation rule below.

The least code that defends the issue's contract, inside its declared `Touches`
footprint, with contract and invariant tests rather than tests of trivia.
Before editing, list every place the change must reach: callers of each
function you change, tests, fixtures, config and exports. A bug fix corrects
the root cause once, in the shared code, not in the one caller that showed it.
A known limit accepted under the
[review protocol](../protocols/review-protocol.md#findings) gets its
`known limit:` comment where it lives. Run
focused checks while editing. Before handoff, resolve the pull request's final
`headRefOid` (`gh pr view <n> --json headRefOid`) and find its `CI` workflow run
(`gh run list --workflow ci.yml --event pull_request --commit <sha> --json databaseId,attempt,status,conclusion`).
Wait for that run to complete (`gh run watch <run-id> --exit-status`). Re-read
its attempt and status after waiting; if a newer attempt is not complete, wait
for it too. Then confirm that every required context named by the
[integrator's CI gate](../protocols/integration.md#gate-mechanics) concluded
`success` at that head (`gh pr checks <n> --required --json name,state,bucket`;
each named context must be present with state `SUCCESS`). Re-check `headRefOid`
and restart verification if it changed. A missing, pending, cancelled or any
other non-success context is unverified, including a runnerless cancellation
printed as `fail` with exit zero. A required-checks watch's exit status never
establishes that the contexts passed. Treat unverified contexts and failures as
that gate does, re-running where it allows: fix a branch failure, and record one
that main's `CI` run or an open flake issue shows the same way as a real
environmental limitation rather than replacing a failed check with a claim.

Where the contract conflicts with the code, is unsafe, forces unnecessary
complexity, or needs a person's decision, do not deviate. On an issue, finish
`returned` using the [outcome handoff](#outcomes). On a pull request, escalate
([human-decisions.md](../protocols/human-decisions.md)).

Read `.agents/protocols/delivery-policy.md`'s "Reviews owed" table for this
diff. When it owes the `agent` review, finish `review`. When it owes none,
finish `integrate` and state `none owed (<reason>)`. Require agent review when
you can name a concrete unresolved risk that warrants it. Copilot is optional
under that policy and is not requested automatically.

Find the pages that describe what the change touches: search the corpus for
each changed command, tool or screen by name, beyond the issue's Pointers.
Draft a rewrite under the pull request's `Corpus update` only as
[corpus-writing.md's agent-loop rules](../protocols/corpus-writing.md#in-the-agent-loop)
allow: each document by title and UUID, the block, and its new text. Follow
[AGENTS.md's Edit corpus rules](../../AGENTS.md#read-for-the-action)
and any governing authoring guidance discovered by purpose. The integrator applies it after merge,
so the corpus never describes unmerged code. Keep it current with every revision.

Under `Corpus update`, keep a `Compared` list with one entry for every regular
page you compared with code, including pages needing no rewrite: title and UUID,
the paths you looked at, the claims covered and your proposed result (`matches`,
`ahead` or `drift`). Use the installed `set_metadata` schema for paths and its
refusal recovery for writes. Pages only found by search stay out of this list.
If you compared no regular page with code, say so explicitly. Keep comparison
coverage and proposed rewrites distinct and current through revisions; the
integrator makes its own comparison after merge.

## Decision records

Consult bundled `get_help({topic: "decisions"})` for the initial-record
threshold and short answer guidance. Apply
[`delivery-policy.md`'s Decision records](../protocols/delivery-policy.md#decision-records)
for repository authority and whether a first record is `decided` as an agent
stance or `open` with a recommendation. Read relevant live corpus sources
rather than treating a pointer as the record.

When code need not cite it, write a new `decided` implementation stance as a
draft in this same PR's `Corpus update`: name its topic, intended creation status
(`decided` stance), and one to three short answer blocks with a brief reason.
Include `related` for the owning regular page and `discussion` for an existing
RFC where applicable. The integrator creates it through
`create_doc` after merge; name a new record as new rather than inventing its
UUID. Do not put a TL;DR, separate decision line, headings or a Links section
in the record. Put guidance on its related page through this PR's `Corpus update`;
put detailed options, evidence and debate in a connected RFC or the linked GitHub
item. This route grants no authority to create an RFC. Discover and follow any
governing decision-authoring guidance through the live corpus.
Keep the draft current through review; do not create an immutable decided
stance before reviewers can correct it.

When this PR's code must cite a new implementation stance, or the topic is
reserved to a person, create the first record now through `create_doc` as
`open`, with its recommendation and brief reason in the same short answer shape,
and `related` and `discussion` where applicable. In this PR's
`Corpus update`, cite its title, record UUID and topic UUID and state its
post-merge disposition: initial agent stance to be decided, or boundary topic
to remain open until a person answers. Code cites the topic UUID, the first
record's UUID retained by successors. While it remains open, keep the record
current with corrections through review; if a person decides it first, use the
[shared decided-record challenge procedure](../protocols/human-decisions.md#challenge-a-decided-record).
Use its returned topic UUID in the built-on line and link the
GitHub item in its answer prose under the procedure below, without a post-merge fix-up.

If the PR closes without merging, the maintainer closing it re-reads and
withdraws any still-`open` record created solely for that PR through
`set_status` with `status: withdrawn` and no answer. Retain records that other
linked work relies on or that are already decided, rejected or withdrawn,
and record that disposition on the PR.

### Build on an open decision

Within an already approved issue whose implementation meets an open decision,
proceed on its recommended option and continue toward merge. State in the
issue or PR:

```text
Built on open decision: <topic>, <topic uuid>, recommended option: <option>
```

Link that item as `owner/repo#n` in the open record's existing short answer prose,
using its `https://github.com/owner/repo/issues/n` or `/pull/n` URL and ordinary
external link marks: plain reference text is invisible to `find_decisions`.
Keep one to three short answer blocks with a brief reason; add no TL;DR,
separate decision line, heading or Links section. Guidance belongs on the related
page through `Corpus update`; detailed options, evidence and debate belong in a
connected RFC or the linked GitHub item.
This is the record's rework list if a person later chooses differently; record
the resulting rework under [run-operations.md's follow-up issue rule](../protocols/run-operations.md#follow-up-issues).

Only a major-impact step, one expensive to reverse, waits for the person's
answer: for example a core technology swap, a data format other systems or
users depend on, or making users migrate. Releases, data migrations and
permission changes are not automatically major impact. On an issue, stop this
item at the dependent step and finish `returned` with `Reason: owner-decision`;
independent items continue in their own runs. On a PR, continue independent
work and commit and push it on that PR before finishing `needs-human`, so the
next run can continue from GitHub. This exception approves no new outcome or
`Implements:` approval; ISSUE_SPEC's ready bar and delivery-policy's review and
merge tiers still apply. Every other human-authority boundary crossing still escalates.

## Revising a pull request

Continue the pull request's remote head; never rebase or force-push it.

- **Review findings:** correct clearly correct, in-scope P1 and P2 findings in
  one batch, plus P3s only when local and inexpensive, and answer the rest with
  evidence (`.agents/protocols/review-protocol.md`, Settling a finding). Answer
  Copilot's remarks in their own threads. The summary lists every finding id
  once, as `corrected in <sha>` or `answered: <evidence>`. Finish `review` when
  the protocol's Rounds rule requires a second round, or when a correction
  carries risk of its own; otherwise finish `integrate`.
- **An integrator's `changes`,** or ub-agents' `changes` for a PR GitHub reports
  as conflicting: fix what it names and finish `integrate`.
- **A Dependabot pull request's `changes`:** before editing, check whether an
  implementer repair round already ran on this PR. If so, finish `needs-human`
  without another repair, including when ub-agents routed a conflict directly
  here. Otherwise make the smallest adaptation and regenerate `pnpm-lock.yaml`
  with `pnpm install` rather than editing it. Route the revised diff by
  ["Reviews owed"](../protocols/delivery-policy.md#reviews-owed); the
  Dependabot-only exemption no longer applies after an implementer commit.
  A fix that needs a product, architecture or API-migration decision finishes
  `needs-human` (one fix round,
  [delivery-policy.md](../protocols/delivery-policy.md#dependabot-pull-requests)).
- **A person's answer:** act on it, and finish `review` when the answer asks
  for verification or the Rounds rule still requires a second round, otherwise
  `integrate`. When it leaves nothing to change, finish without a commit.

Apply [handoff merge readiness](#handoff-merge-readiness) on revisions as well as
initial issue implementations. Run final validation on any new head.

## Handoff merge readiness

Before handing off an issue implementation or PR revision as `review` or
`integrate`, fetch `origin/main` and run `git merge-tree --write-tree origin/main HEAD`.
Exit 0 is clean, 1 means conflicts, and other errors mean the check failed.
Resolve conflicts by merging the base into the assigned branch, never rebasing
or force-pushing; the integrator makes no fix-up commits. When repairing a
concrete integration defect named by the integrator's `changes`, the implementer
may use the same non-rewriting merge of `main` if the fix needs it. A base
advance alone leaves a clean head unchanged for the
[integrator's merged-tree gate](../protocols/integration.md#gate-mechanics).
After a repair, rerun affected and required final checks, verify merge readiness,
then push and hand off the new SHA under the existing exact-head review and
rounds rules. Use existing defer or human-decision routes for a failed check or
unresolved maintainer choice.

## Boundaries

No commits to `main`, no landing PRs, no authoritative review of your own diff, and
nothing outside the issue's footprint — scope found mid-flight becomes a finding
or a new issue. The merge tier and the final gates belong to the integrator.

Read the corpus the issue's Pointers cite, and relevant linked decisions,
under [AGENTS.md's read rules](../../AGENTS.md#read-for-the-action), which own
stale pointers and when missing context stops an edit (`defer`, naming the
tool and failure). A strictly mechanical change says in its handoff why no
product context could affect it.

## Outcomes

`review`, `integrate`, `returned` (issue runs only), `needs-human`, or
`defer`.

For `returned`, name the missing or invalid contract and use this summary:

```text
Grounding: <origin/main SHA>
Reason: <stale-contract|unsafe|unnecessary-complexity|owner-decision> — <one sentence>
Evidence: <URL or concise pointer>
```

On an issue, push the branch you were given and open its pull request against
`main` with this body, as short as complete, before finishing `review` or
`integrate`:

```text
Closes #N

## Outcome
<one to three bullets>

## Verification
<one short line per acceptance criterion, then the documented command results>

## Findings
None. | <material facts or links; no merge-tier ruling>

## Corpus update
Compared:
- <title> (<uuid>) — paths: <paths looked at>; claims: <claims covered>; proposed result: <matches|ahead|drift>.
Or: None — no regular page compared with code.

Rewrites: None — <why no documented claim changes> | <title> (<uuid>), block <id>: <new text> | <title> (<uuid>), reshaped: <sections and their new text, blocks removed>

## Self-review
KISS: <why this is the least defensible change>
Tests: <why coverage protects contracts without testing trivia>
Not checked: None | <what was not run or verified, and the risk it leaves>
Corpus: not used — <why no product choice needed it> | <title> (<uuid>) — <one line on usefulness>
```

Link logs instead of pasting counts. The summary links the pull request, names
the grounding SHA, the reviews owed and the memories saved or updated, or
`none`, and nothing else.

For a qualifying problem, use [retrospectives.md](../protocols/retrospectives.md)
and the implementer board.
