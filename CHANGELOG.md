# Changelog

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
