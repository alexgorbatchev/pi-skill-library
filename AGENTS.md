---
created_on: 2026-11-05 11:57
last_modified: 2026-12-26 18:28
status: current
---

# pi-skill-library

Pi extension that discovers optional skill libraries and expands explicit `/library:<name>` invocations.

## Commands

- `just setup`: install locked dependencies with Bun 1.5 or newer.
- `just run`: start Pi with the local extension and real user settings.
- `just check`: read-only formatting, lint, types, unused code, and coverage checks.
- `just test`: execute tests through the shared isolation supervisor.
- `just fmt`: format source, configuration, and the justfile.

## Runtime contracts

- Preserve the default export from `src/index.ts`; keep package exports and the Pi extension manifest aligned.
- Use the maintained `@earendil-works` SDK and explicit compatible peer ranges. Prefer native SDK event types to duplicate local structures.
- Keep library skills outside Pi's default skill registration. Use the native skill loader for metadata and diagnostics, then expand only explicit library commands.
- Preserve the settings key `@alexgorbatchev/pi-skills-library`, including its plural spelling. Resolve relative paths against their settings directory, deduplicate roots, and prioritize project libraries over user libraries.
- Stop ancestor discovery at the nearest Git root. Assign each skill to its most specific containing library root.
- Refresh discovery on session lifecycle events. Use follow-up delivery when Pi is busy and suppress transcript reports without a UI.
- Render both plain and structured library reports, including discovery diagnostics.

## Tests and artifacts

- Update meaningful behavioral tests whenever executable behavior changes. Exercise the installed Pi loader and event runner with real owned filesystem fixtures.
- `just test` enforces at least 90% line and function coverage of non-test source through `bunfig.toml`. Include unexecuted source with the coverage preload; exclude tests and fixtures, and exclude `scripts/` if introduced. Reproduce blocking baseline failures on the untouched base and repair the smallest prerequisite without weakening gates.
- Consume the shared `@alexgorbatchev/pi-test-isolation` runner and preload from GitHub, pinned to a full commit SHA; never copy the implementation here.
- Keep Bun environment-file loading disabled. Direct `bun test` must fail outside isolation.
- Tests remove owned files and processes on every outcome. The supervisor waits for its process group before removing private home, caches, sessions, and scratch; it is not a filesystem sandbox.
- Compare checkout scratch, system temporary files, and processes before and after test changes.
- Use task-owned `.tmp/` children for disposable artifacts, `.state/` for retained records, and `.cache/` for regenerable caches. Never delete shared scratch by name.
- Keep tests and tooling out of published packages; inspect the actual package contents before publication.

## Boundaries

- Record standing project instructions in the narrowest applicable guide and update existing rules in place. Never record task history, progress, or handoffs here.
- Commit the lockfile and keep CI on the verified Bun version.
- Publish required versions through the existing tag workflow after checks pass, with matching package and tag versions.
- Never publish credentials, private hostnames, or private tracker references.
