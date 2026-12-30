# OpenCode Session Push

Use Node 24 (see `.node-version`) and npm. Run `npm ci --ignore-scripts` from
the repository root. Before committing, run:

- `npm test` — rebuild and exercise the package with Node's test runner.
- `npm run typecheck` — check source, tests and the compile-only V2 SDK
  probes in `test/host-contract.ts`.
- `npm run build` — replace `dist/` with ESM JavaScript for `.` and `./tui`.

Use `.ts` for relative imports; TypeScript rewrites them during build. Keep
tests under `test/` with the `.test.ts` suffix. Write a failing test before
adding behavior. Use the public OpenCode V2 APIs. The SDK currently supplies
types only in production code. Declare any new runtime imports (including
`@opencode/plugin/rpc`) in `dependencies` before shipping them.

Use synthetic sessions, isolated profiles and mocked delivery. Keep credentials
and session contents out of fixtures, logs and packages. Installing or loading
the plugin must never send a notification. Live delivery and publication
require separate authorization.
