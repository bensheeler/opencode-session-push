# OpenCode Session Push Implementation Plan

> **For agentic workers:** Use subagent-driven-development or executing-plans to implement this plan task by task. Checkboxes track work.

**Goal:** Deliver opt-in, per-session Pushover alerts for OpenCode V2.

**Architecture:** One package with a TUI slash command, typed RPC, persistent server preferences and server-side event handling. A small provider adapter handles Pushover transport.

**Tech Stack:** TypeScript, OpenCode V2, Node 24 for development, npm, native fetch.

**Spec:** [Session Push design](../specs/2026-12-30-session-push-design.md)

## Global Constraints

OpenCode V2 only. MIT, minimal dependencies, Pushover only, per-session opt-in, no activity detection. No live notifications or real credentials; mock transport. Use isolated local fixtures, never an everyday OpenCode profile. No publication or external infrastructure.

## Review Focus

1. Project locations receiving overlapping events must not leak settings or duplicate alerts.
2. A reply, disable, archive, deletion or shutdown during a delay must cancel pending work.
3. A blocked nested agent must reach its enabled root while background results stay silent.
4. Malformed options, API errors and disabled titles must not leak sensitive details.
5. A published package must resolve both entry points outside the source tree.

Use a failing regression test before each production behavior. Run the focused tests to see red, implement, check green, then run `npm test`, `npm run typecheck` and `npm run build` before each implementation commit.

### Task 1: Foundation and host contract

- [x] Create `package.json`, lockfile, TypeScript config, `.gitignore`, `AGENTS.md` and basic test infrastructure. Use strict TypeScript, ESM and installed OpenCode 2.6.7-compatible public SDK types. Use Node 24's test runner or a minimal equivalent. Build usable JS exports `.` and `./tui` with npm, no lifecycle scripts required for users. Keep the package file list explicit.
- [x] Test package loading and fail for missing server/TUI definitions. Implement minimal `src/index.ts` and `src/tui.ts` entry points; avoid temporary product features. Test meaningful behavior of the exported plugin contract.
- [x] Verify the installed V2 contract for events, storage, TUI and RPC with isolated checks (no paired device, credentials or network delivery). Record evidence/constraints for integration. Full runtime exercise of working commands and packed plugin belongs to Task 5.
- [x] Verify the scripts, review and commit the foundation.

### Task 2: Configuration and Pushover

- [x] Write `test/config.test.ts` and `test/pushover.test.ts` for omitted/partial/invalid options, disabled events, missing credentials, network/API failures, timeouts, priority mapping, form encoding and no leaks. Mock fetch; assert the exact destination and permissible fields.
- [x] Implement `src/config.ts`: export `parseConfig(options: unknown): Config` with `includeSessionTitle` (default true) and `events` mapping `permission`/`failed` to `high`, `question`/`completed` to `normal`. Accept `off`, `normal`, `high` overrides. Reject invalid supported values with safe diagnostics. Use OpenCode plugin options; no separate config.
- [x] In `src/providers/provider.ts` define a small typed delivery contract: `send({title, message, priority})`, readiness and bounded, sanitized failure results. In `src/providers/pushover.ts` implement a provider with injectable fetch and environment (`PUSHOVER_APP_TOKEN`, `PUSHOVER_USER_KEY`). Send only token/user/title/message/priority, using Pushover priority 0 or 1. Fixed endpoint `https://api.pushover.net/1/messages.json`, reject redirects, enforce provider length limits, no retries, no raw errors or sensitive logs.
- [x] Verify and commit. Report the exported signatures to the controller.

### Task 3: Session preferences and controls

- [x] Write failing tests in `test/sessions.test.ts` and `test/tui.test.ts` for default off, idempotent commands, isolation, persistence across new instances, cleanup on archive/delete, errors, no TUI session and invalid arguments. Exercise server RPC with realistic context doubles. Do not clear on UI changes, disconnect or plugin cleanup.
- [x] Add `src/sessions.ts` for persistent enable/disable/status by session ID using V2 storage. Expose a shared preference interface for the server and events, including a cancellation path on disable. Avoid stale writes and silently enabling on errors.
- [x] Register validated session commands in `src/rpc.ts` and `src/index.ts` and use `src/tui.ts` to bind `/notify`, `/notify off`, `/notify status` with immediate toast feedback and readiness. No model turn. Scope to the current session, handling root relationships explicitly. Preserve server-side secrets. Subscribe to archive/delete with cleanup; Task 4 extends event handling.
- [x] Check real V2 slash and RPC signatures, verify and commit. Report interfaces, lifecycle and location decisions.

### Task 4: Event handling and scheduling

- [x] Use failing tests with deterministic time and realistic V2 fixtures in `test/events.test.ts` and `test/notifications.test.ts` for all event routing, boundary delays, cancellation, duplicates and content restrictions below.
- [x] In `src/events.ts` and `src/index.ts` consume the ordinary V2 event stream, with cleanup. Resolve nested children to an opted-in root for permission and question requests. Ignore non-question forms, child execution outcomes, individual tools, retries and manual interruptions. Suppress unrelated locations and duplicate deliveries. Default to silence on uncertain ancestry or preference.
- [x] In `src/notifications.ts` schedule permission/question at 2000 ms, completed at 3000 ms, failed immediately. Cancel requests on reply/cancellation and pending completion on next turn. Cancel on disable/archive/delete/dispose, including races with async lookups. Deduplicate without unbounded state. Recheck preferences before dispatch. Apply `off`, `normal`, `high` as configured.
- [x] Use generic bodies (`Permission required`, `Question waiting`, `Turn completed`, `Turn failed`) and `OpenCode` with optional root title; `includeSessionTitle: false` must exclude all titles. Never forward prompt, commands, paths, tool results, errors or question details. Handle delivery failures without disturbing the stream.
- [x] Verify and commit.

### Task 5: Integration and reliability

- [x] Exercise the complete package in `test/` using realistic V2 events, storage, RPC and a mocked HTTP boundary. Check multiple simultaneous sessions and locations, nested children, rapid follow-ups, late replies, opt-out races, lifecycle, disabled titles, no credentials, duplicated events and plugin reload. Assert payloads and absence of attempts when disabled.
- [x] Pack, extract/install outside the source tree and verify both entrypoints, including runtime resolution. Test actual OpenCode V2 locally with a disposable isolated profile, synthetic data, no paired device, no external delivery and no model or shared-service access. Add a reproducible, guarded smoke check under `scripts/` as appropriate. State exactly which paths were verified live vs simulated.
- [x] For any identified defect, add a failing test first and correct the owning module. Verify scripts, clean up only disposable fixtures and commit.

### Task 6: Documentation and release preparation

- [x] Write `README.md`, `LICENSE` (MIT) and contribution instructions. Explain installation from a package and local build, configuration, commands, timing, session lifecycle, Pushover prerequisites and priorities, title disclosure, error handling, development, tests, limitations and troubleshooting. Distinguish package preparation from publication. Avoid private or environment-specific details in public docs.
- [x] Verify sample options match the implementation. Inspect actual npm pack contents/metadata, ensure reproducible install/build/test instructions and no sensitive or accidental files. Run full checks and commit. Do not publish.

## Local verification of 0.1.0

- Node 24.24.0: 55 tests passed. Type checking and compilation passed. A clean offline build reproduced the same 12-file npm tarball byte for byte. Both exports loaded in a fresh consumer with no runtime dependencies.
- The guarded smoke check ran the packed server plugin on OpenCode 2.6.7 with a disposable profile and loopback-only networking. Additional terminal trials verified all three commands, their toasts, the home-screen hint, tab closure and reconnection. The commands caused zero model turns. Two independent preferences survived four server launches.
- In separate trials, a local stub supplied synthetic model responses and a test wrapper intercepted Pushover HTTP requests. The real server emitted permission, question, success, failure and interruption events. Tests covered nested questions, rapid follow-ups, opt-out and re-enable, two active projects with opposite title policies, reload, archive/restore with simulated removal failures, deletion and the README options.
- Same-directory workspace turnover, delayed lookups, queue saturation, API errors and unexpected stream shutdown used deterministic test doubles. No live Pushover delivery, device notification, SSH or tmux session was required.

### Operational limits

The enabling workspace owns the session preference. If a subscription stops unexpectedly, pending alerts are cancelled and the terminal suggests `/reload`. During sustained storage failure, an unsuccessful removal and fallback write leave the session blocked in memory. If writes keep failing through restoration, a restart can expose the old stored preference. A successful `/notify off` after storage recovers clears it. Very large bursts of preference changes can also cancel pending work conservatively.
