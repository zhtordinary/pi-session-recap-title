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
