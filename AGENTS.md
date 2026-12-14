# Contributing to Doodle

Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing code. The same rules apply to people and agents.

- Reproduce the problem or state a verifiable outcome first. Check assumptions against existing examples and compatibility tests.
- Keep one operation and its error handling together. Put one blank line between unrelated operations. Use short scopes, descriptive names and multiline control flow.
- Give each function one purpose. Extract useful operations. Avoid splitting functions to satisfy metrics. Explain constraints and decisions in comments.
- Keep the installed executable self-contained. A normal build must work without npm, a database service or a network connection.
- Coordinate shared contracts, dependency manifests and migrations before editing them. Keep unrelated refactoring separate.
- Run the focused check for the changed module, then `make -j4 verify`. Follow the [review policy](CONTRIBUTING.md#review-a-change).
- Changes to permissions, dependencies, persisted data, compatibility expectations or skipped checks need explicit human review.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) for every commit. For example, `fix(server): release the port on shutdown`.

The body is optional. Use it to explain why the change was necessary. Keep it easy to read in a terminal. Omit headings, change summaries, file lists and validation results.

## Pull requests

Follow the title and description conventions of recent Doodle pull requests. If there is no precedent, use Conventional Commits for the title.

Explain why the change matters in short paragraphs. Start with the problem or the need. Include constraints that affect the decision. Omit headings, file lists and validation results. The diff and CI show those details.

Link the related issue. Assess each change by the impact and visibility of a failure. Follow [Ship, Show or Ask](CONTRIBUTING.md#review-a-change) for the actual change, even if the issue label differs.

Use the linked issue or a review comment for a short reproduction, expected behavior, checks run and remaining uncertainty. When a human decision is needed, ask one specific question there. Flag new dependencies, changed assumptions and skipped or weakened checks.
