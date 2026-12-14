# Contributing to Doodle

Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing code. The same rules apply to people and agents.

- Reproduce the problem or state a verifiable outcome first. Check assumptions against existing examples and compatibility tests.
- Keep one operation and its error handling together. Put one blank line between unrelated operations. Use short scopes, descriptive names and multiline control flow.
- Give each function one purpose. Extract useful operations. Avoid splitting functions to satisfy metrics. Explain constraints and decisions in comments.
- Keep the installed executable self-contained. A normal build must work without npm, a database service or a network connection.
- Coordinate shared contracts, dependency manifests and migrations before editing them. Keep unrelated refactoring separate.
- Run the focused check for the changed module, then `make -j4 verify`. Report any check you could not run. Use the review policy and pull request template.
- Changes to permissions, dependencies, persisted data, compatibility expectations or skipped checks need explicit human review.
