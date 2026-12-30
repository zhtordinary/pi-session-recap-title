# Changelog

## 2.0.1 - 2026-12-30

- 发布维护版本，使用 npm Trusted Publishing 生成 provenance 供应链证明。

## 2.0.0

- Rebuilt recap generation around one model call and deterministic structural validation.
- Unified persisted task flow into one five-state `tasks` array and kept historical JSONL readers compatible.
- Made malformed responses and provider failures fail-soft without advancing coverage or creating cross-turn review debt.
- Preserved title lifecycle, incremental windows, editor identity markers, archive barriers, usage records, and host configuration contracts.

## 1.0.13

- Resolve uniquely matching continuous evidence and missing assistant references without accepting rewritten, ambiguous, numeric or code-block quotes; bind reviewer approvals to the reviewer's exact supporting text.
- Bind completed checks to the requested subject and the same final answer, distinguishing failed findings from unfinished investigations or separate implementation.
- Use a bounded independent evidence review for ambiguous new assessments; require exact supporting text and restrict any corrected title to a narrower, non-operational scope.
- Retain both completed checks and explicitly requested remaining work instead of silently omitting either.
- Permit one additional bounded repair for changed invalid quotes or completion evidence and newly exposed validation problems; preserve disputed identities and record each request's usage.
- Distinguish one pending action from its repeated wording and dependent state, retain separate named tasks, and reject conditional future actions; narrow unsupported compound pending titles only to their directly evidenced action.
- Retain a directly preceding unfinished-work heading as part of a continuous pending quote and revalidate a complementary completed/pending pair when repairs omit each other's valid item.
- Preserve explicitly delivered hypothetical assessments as condition-bound judgments, not real-world verification, and do not advance an empty recap when such a result is omitted.
- Avoid interpreting “保证实际” as “证实” completion evidence.

## 1.0.12

- Accept a direct character-count result as completion for its named item, including `uvwxyz：6 个字符` and `uvwxyz 共 6 个字符`, while retaining separately requested pending items even when the request quote names only the counting action; reject unrequested, hypothetical, negated, or different-subject counts.
- Guide automatic titles to use only subjects, actions, and business terms grounded in the session.
- Require the same production-release scope evidence when renaming an existing pending delivery as when adding a new pending release.
- Validate delivered implementation details and comparison reports against their continuous answer context, including intervening corrections.
- Preserve independently requested unfinished subtasks and their active parent, and include affected existing tasks when repairing a partial result.
- Require pending-task requests and their context to precede the cited answer; later discussion cannot retroactively authorize earlier work.
- Preserve distinct fix, reproduction, and acceptance identities, and retain completed work when separating a still-blocked subtask.

## 1.0.11

- Link a final answer that follows “continue” to its effective user request so that a supported title correction is accepted, including across a Recap coverage boundary.
- Ground task updates in quoted spans of final visible answers and explicit user requests, distinguish delivered assessments from unstarted implementation, preserve separate pending metadata (`pendingTasks` and `taskOrder`) alongside ordinary tasks, and track unresolved or disputed task IDs across turns (`unresolvedTaskIds` and `disputedTaskIds`) until verified.
- Reconcile completed subtasks and blocked acceptance with their existing identities; keep production release pending only when it is explicitly requested or already part of the unresolved work.

## 1.0.10

- Keep feasibility and planning distinct from execution. Tie task changes to visible answers and use bounded evidence from the current branch to close tasks whose delivery was missed.
- Keep automatic titles on the main goal and correct titles that drifted to a side discussion. Preserve manual session names and edited Recap headings.
- Carry validated task identity markers through Recap editing so reordering, deletion, renaming, and repeated titles retain the intended IDs; confirm mixed deletion and unmarked additions.
- Resolve mixed weak and missing model IDs without positional array fallback, and give new tasks distinct IDs while retaining legacy saved IDs.
- Reject malformed, partial, duplicate-ID, invalid-status, and unsupported evidence results without advancing coverage. Preserve empty no-op results and existing saved Recaps.
- Open the saved Recap without another model call when there is no new delta; do not display a blank editor for an empty marker.

## 1.0.9

- Preserve parenthesized status words that are part of a task title when the row already has a status glyph, while continuing to read markerless legacy rows.
- Align edited tasks with saved IDs across repeated titles, renames and insertions, without changing the saved Recap format.

## 1.0.8

- Resolve same-title task updates using their explicit positions after stable IDs, and match vacated titles without overwriting unrelated tasks.
- Generate stable task IDs with a distinct prefix while preserving existing numeric-only hash IDs when reading saved Recaps.
- Reserve existing task IDs across the full edited task list, including repeated titles and inserted tasks.

## 1.0.7

- Match tasks globally by stable ID, existing title, then explicit weak position so reordered or conflicting output cannot claim another existing task first.
- Preserve explicit stable IDs when different tasks have the same title; ignore invalid weak positions rather than matching array indexes.

## 1.0.6

- Map weak positional task IDs to their explicit task position even when a model returns a partial task list, avoiding duplicate task nodes.

## 1.0.5

- Ignore empty coverage markers when loading the latest displayable Recap while still advancing the coverage boundary.
- Reuse stable task identities when model output falls back to positional IDs such as `task-1`.

## 1.0.4

- Process long Recap backlogs in complete contiguous windows so coverage never skips the middle of a conversation.
- Replace positional task IDs with stable content-derived IDs while preserving strong IDs across task title and status changes.

## 1.0.3

- Use recognizable task and feature names for session titles, including concise titles for short requests.
- Keep automatic titles stable during task progress and verification. Rename only for a clear change of goal or to make the original topic easier to find.
