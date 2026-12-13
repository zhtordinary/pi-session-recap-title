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
goal and recognizable terms. Later recaps keep that title while the task list
tracks progress, verification, and follow-up work. Recap can propose a new
title when the main goal changes or the existing title needs clarification.
Manual session names and explicit edits to Recap titles remain authoritative.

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
from a new task. Invalid or incomplete model results are repaired or rejected
without advancing their coverage boundary; legacy saved entries remain readable.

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
