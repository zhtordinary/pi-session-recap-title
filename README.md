# pi-session-recap-title

Pi extension for cumulative session recaps and Chinese session titles.

The npm package and plugin identity are `pi-session-recap-title`. To preserve
existing JSONL and local configuration, the runtime keeps the
`session-recap-title:` custom-entry protocol and `session-recap-title/`
configuration directory. The package is loaded by Pi and integrates with Pi-Web
Reader through the `session-recap-title:result` and related custom session
entries. It uses the active Pi model by default and does not include provider
credentials.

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
