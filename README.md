# pi-session-recap-title

Pi extension for cumulative session recaps and searchable session titles.

The package owns title generation, recap generation, incremental coverage, task-flow editing, and the `session-recap-title:*` JSONL entries. It uses the active Pi model by default and never stores provider credentials.

## Installation and configuration

The package requires Pi Agent Core 1.7 or later, `@earendil-works/pi-ai`, and `@earendil-works/pi-coding-agent`.

Configuration is stored in the host Agent data directory under `session-recap-title/`. The supported model settings are the package model mode, provider/model selection, `thinkingLevel`, `responseSpeed`, and `retry.maxRetries` (0–5 additional provider-request retries). The package also emits `pi-web:response-speed-tier:v1` for host-controlled service-tier selection.

The command-line flags are:

- `--recap-disable` disables automatic recaps.
- `--recap-model <provider/model>` selects the recap model.
- `--recap-fallback-model <provider/model>` enables one fallback call when the primary request cannot complete.

The commands are:

- `/recap` generates or updates the cumulative recap. With no new conversation delta it opens the saved recap editor.
- `/recap-view` opens the saved recap editor.

## Recap contract

Each normal recap request makes one logical model request, with the configured provider retry count applied to failed requests. The model returns a JSON object with an optional `title` and a `tasks` array. Each task has a non-empty `title`, one of `active`, `completed`, `paused`, `blocked`, or `pending`, and an optional unique `id` no longer than 80 characters. The package checks only this structure and leaves task meaning to the model.

The saved result uses one `tasks` array for every status. The display uses `○` for the title, `◐` for active tasks, `✓` for completed tasks, `○` for paused tasks, `✗` for blocked tasks, and `⋯` for pending tasks. Stable task IDs use the `task-h` prefix; saved numeric IDs remain readable.

A valid empty task array advances the coverage boundary without replacing the saved display. A failed request or malformed response is fail-soft: it leaves the saved recap and coverage boundary unchanged, and a later conversation delta can try again. An explicitly configured fallback is used at most once and only for an unavailable or failed primary request; malformed model output ends the current update without another logical request.

Coverage advances through contiguous conversation windows. Covered evidence is selected only to bound model context, while the current delta owns the coverage boundary. Titles are normalized to a short searchable form: Chinese-oriented titles use 4–24 display units, space-separated titles use 2–12 words, and one ASCII colon becomes a full-width `：`.

## Titles and editing

The first completed effective user turn supplies the first automatic title. Tool calls, tool results, thinking blocks, aborted answers, and pure continuation prompts do not become title material. Later recap updates may keep the title or follow a changed main goal. A manual session name, `session-recap-title:manual-title`, or a title edited in `/recap-view` protects that title from automatic replacement. Reader writes `pi-web:session-title-source` entries for explicit manual names and Reader/subagent-generated names; legacy names without a source marker remain eligible for recap replacement because their origin cannot be proven.

The recap editor places an identity marker after each saved task. Keep the marker when renaming or moving a task. Remove a marked line to delete it and add an unmarked line to create a task; mixed deletion and insertion asks for confirmation. Saved results and Reader displays contain the task flow without editor markers.

## Host integration

The package keeps these custom entry names and host events stable:

- `session-recap-title:result`
- `session-recap-title:title`
- `session-recap-title:manual-title`
- `pi-web:session-title-source`
- `session-recap-title:anchor`
- `session-recap-title:attempt`
- `session-recap-title:usage`
- `session-recap-title:archive-guard:v1`
- `pi-web:archive-barrier:v1`
- `pi-web:archive-barrier-update:v1`

Archive preparation covers the parent, side, and owned-child session family while allowing an independent fork. Active requests are cancelled on lifecycle changes, and usage entries record separate `recap` and `title` calls.

Reader consumes the structured result through its recap adapter. Historical JSONL entries remain readable without rewriting session files.

## License

MIT. See [LICENSE](./LICENSE).
