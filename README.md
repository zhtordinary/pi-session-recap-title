# pi-session-recap-title

Pi extension for cumulative session recaps and searchable session titles.

The npm package and plugin identity are `pi-session-recap-title`. To preserve
existing JSONL and local configuration, the runtime keeps the
`session-recap-title:` custom-entry protocol and `session-recap-title/`
configuration directory. The package is loaded by Pi and integrates with Pi-Web
Reader through the `session-recap-title:result` and related custom session
entries. It uses the active Pi model by default and does not include provider
credentials.

## Session titles

The first completed turn provides a short title centered on the user's concrete
goal and recognizable terms. Recap retains a title that still identifies the
main goal. An automatic title can change when the user changes that goal or
when the current title points to a side discussion or describes the goal
poorly. A change must cite an effective user request backed by a visible final
answer. If a later turn only says to continue, its final answer supports the
request it continues. Manual session names and explicitly edited Recap headings
are protected separately.

## Task flow and coverage

A feasibility question or proposed plan does not start the work it describes.
When the user explicitly requests an independent assessment and receives it,
Recap records that assessment as completed, without marking the proposed work
as started. Task changes cite a final visible answer that supports the scope
and status. New pending work must be grounded in a user request. A production
release is tracked when explicitly requested or already part of an unresolved
release task; candidate acceptance alone does not imply a production switch.

Each update reads new turns on the current branch and a bounded selection of
covered evidence about the main goal and unresolved tasks. Covered evidence
can correct an automatic title or close an existing task by stable ID. It
cannot create or reopen tasks or move the coverage boundary. The extension
appends Recap entries during normal updates; it does not rewrite historical
messages or run a migration. With no new delta, `/recap` opens the saved
Recap instead of regenerating it.

## Editing a Recap

`/recap-view` and the editor opened by `/recap` show an identity marker at the
end of each existing task. Keep that marker with the task when editing its
name, status, or position; delete the whole line to remove a task. Add a new
row without a marker. If one edit both deletes existing tasks and adds unmarked
rows, a confirmation explains the identity change before saving. Markers are
only used in the editor; saved Recaps and Reader displays keep their existing
format. Cancelled, malformed, duplicate, or unknown markers do not overwrite
saved tasks.

Model updates use stable IDs first, matching titles next and explicit weak
position IDs last. A weak position alone cannot reliably distinguish a rename
from a new task. Evidence quotes must match a continuous answer span; bold-formatting
differences are resolved only when they identify one unique original span. Completed
checks are tied to the requested subject and final answer, not to the success of
the underlying operation. When an assessment's completion is ambiguous, one
of the bounded repair calls may independently review the same request and answer;
any supporting quote must be exact, and a narrower title cannot add an operation.
Malformed results and unsupported evidence references get bounded, reason-aware
repair, while pending tasks are stored cleanly in `pendingTasks`
and `taskOrder` and cross-turn disputed task IDs (`unresolvedTaskIds` and
`disputedTaskIds`) render as uncertain until verified. Only validated results
advance coverage, and evidence references are not stored in the display
format. Legacy saved entries remain readable.

## Requirements

- Pi Agent Core 1.7-compatible runtime
- `@earendil-works/pi-ai`
- `@earendil-works/pi-coding-agent`
- A configured provider/model in the host Pi environment

Configuration is stored in the host Agent data directory under
`session-recap-title/`. The Reader owns display and contract adaptation; the
extension owns recap generation, title generation, and its persisted entries.

## License

MIT. See [LICENSE](./LICENSE).
