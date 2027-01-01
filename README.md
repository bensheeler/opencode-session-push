# OpenCode Session Push

Run `/notify` before stepping away from a long task. [Pushover](https://pushover.net/)
can tell you when OpenCode needs input, finishes a turn or hits a failure.
Every session starts **off**. Installing or loading the plugin sends nothing.
Tested with OpenCode V2.6.7.

## Install

Version 0.1.0 is unpublished. Choose one local package directory:

- **Source checkout:** With Bash, Node 24 and npm, run the setup script from
  any directory (adjust the path for your checkout):
  ```sh
  ~/code/opencode-session-push/scripts/setup.sh
  ```
  It installs locked dependencies, builds `dist/` and prompts in your terminal
  with input hidden only if the credential file is missing. Use the absolute
  checkout root as the package directory. To update, run `git pull --ff-only`
  in the checkout and rerun setup. Existing credentials are never overwritten.
- **Built npm tarball:** In a fresh directory, extract a trusted package:
  ```sh
  tar -xzf opencode-session-push-0.1.0.tgz
  cd package
  pwd
  ```
  Use this extracted directory as-is. There are no runtime dependencies to install.

Merge one entry into `plugins` in your project’s `opencode.json` or global
`~/.config/opencode/opencode.json`. Replace the example path with the absolute
directory from above. [One entry loads both server and terminal parts](https://opencode.ai/docs/build/plugins).
This example hides titles and skips successful turns:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/opt/plugins/opencode-session-push",
      "options": {
        "includeSessionTitle": false,
        "events": { "completed": "off" }
      }
    }
  ]
}
```

**After publication only:** If this version is released on npm, replace the
path with `opencode-session-push@0.1.0`.

Run `/reload` in OpenCode after setup or updates, then check `/notify status`.

## Connect Pushover

Sign in to Pushover on a receiving device, get your user key from the dashboard
and [register an application](https://pushover.net/apps/build). Setup stores
these two strings as JSON in `~/.config/opencode-session-push/credentials.json`
on the **OpenCode server**:

- `PUSHOVER_APP_TOKEN` — the application’s API token
- `PUSHOVER_USER_KEY` — your user key

The file is plaintext. Keep it private (0600) in its own directory (0700),
both owned by your account. `~/.config` must also belong to you and disallow
group and other writes. Symlinks at these paths are rejected. To rotate keys,
remove the old file and rerun setup.

Alternatively, supply both names as environment variables via a secret manager.
A complete environment pair wins; an incomplete pair is ignored. Keep secrets
out of OpenCode config, shell history, logs and source control. Other plugins
and subprocesses may inherit variables or read your files. Use trusted code.

**Titles are included by default.** A notification such as
`OpenCode · Refactor checkout` / `Permission required` can expose sensitive
session names to Pushover and on a lock screen. Keep `includeSessionTitle`
set to `false` for just `OpenCode`. The server sends credentials, title, generic
message and priority directly to Pushover over HTTPS. It adds no prompts,
questions, commands, paths, tool output, errors or links. Alerts are one-way:
no OpenCode device pairing, remote access, replies or approvals.

## Choose a session

In a **top-level session** in the terminal, use `/notify` to enable alerts,
`/notify status` to check the setting and Pushover readiness, or `/notify off`
to disable them. If Enter selects an autocomplete suggestion, press Enter again
to submit. Each command shows a toast without starting a model turn. Repeating
it is safe. Even if Pushover is unconfigured, the server saves your choice.

The setting survives turns, closed tabs, disconnects and server restarts.
Disabling, archiving or deleting the session clears it and cancels pending
alerts. After unarchiving, run `/notify` again.

| `events` key | Message | Default | When it sends |
| --- | --- | --- | --- |
| `permission` | Permission required | `high` | After 2 s if unanswered |
| `question` | Question waiting | `normal` | After 2 s unless answered or cancelled |
| `completed` | Turn completed | `normal` | After 3 s unless another turn starts |
| `failed` | Turn failed | `high` | Immediately |

Omitted options use the defaults. Set any event to `off`, `normal` (Pushover
priority 0) or `high` (1, bypasses quiet hours). A nested agent’s permission
requests and questions follow the root session’s setting. Only root turn
outcomes count. A running direct child can suppress its parent’s completion
alert. Tool results, retries and manual interruptions stay silent.
There’s no activity or terminal focus detection.

## Troubleshooting

- **Missing command?** Check the package directory contains `package.json` and
  built `dist/` files. Check option names and values, then try `/reload`.
- **Pushover not configured?** Check the file and permissions above and run
  `/reload`. For environment changes, restart the server with both variables.
  “Pushover ready” only confirms both are present. It doesn’t test delivery.
- **Missing alert?** Check `/notify status`, event overrides, device settings
  and server access to `api.pushover.net`. Look for `Session Push:` in server
  logs. Delivery failures produce a generic warning at most once per minute
  per plugin instance. Redact sensitive data before sharing diagnostics.

Delivery is best effort. Ambiguous session ownership or heavy load can cause
skipped alerts. Up to two requests run at once, with room for 32 waiting.
The five-second delivery timeout includes queue time. Failures don’t interrupt
turns. There are no retries or notification history; pending alerts are lost
on reload or shutdown.

## Contributing

Add a failing test for behavior changes, use synthetic sessions and mock
delivery. From the repository root with Node 24, npm, Bash, Python 3 and `tar`
on your path, run:

```sh
npm ci --ignore-scripts
npm test
npm run typecheck
npm run build
npm pack --ignore-scripts
```

Tests rebuild and check both packed entry points. Inspect the resulting archive
with `tar -tzf opencode-session-push-0.1.0.tgz`. Packing is local and publishes nothing.

Optional: on Linux with working Bubblewrap namespaces, `bwrap`, `which` and a
standalone OpenCode V2 binary named `opencode` on your path, run
`node scripts/smoke.ts --isolated` after building. It checks the packed plugin’s
off → on → off RPC sequence against a disposable loopback-only server with
no credentials, model calls or live delivery. It doesn’t drive the terminal UI.

Include test results in your change description. Keep real credentials, session
contents and personal profiles out of tests and reports.

[MIT License](LICENSE)
