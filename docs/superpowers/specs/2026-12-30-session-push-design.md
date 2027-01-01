# OpenCode Session Push

Help someone step away from a running OpenCode V2 session and know when to come back. Installing the plugin alone must never send a notification.

## User experience

In the terminal, `/notify` enables the current session, `/notify off` disables it, and `/notify status` reports the current setting and delivery readiness. A toast confirms each action without starting a model turn. Repeating a command is safe. Other sessions stay off until explicitly enabled.

Remember an enabled session across turns, closed tabs, SSH disconnects, tmux detachments and service restarts. A tab can be reopened while its session keeps working. Archiving, deleting or manually disabling the session clears the preference and cancels pending notifications. Reopening an archived session requires a new opt-in.

| Event | Default priority | Wait | Cancel when |
|---|---|---|---|
| Permission request | high | 2 s | Answered |
| Question form | normal | 2 s | Replied to or cancelled |
| Top-level turn completed | normal | 3 s | A new turn starts |
| Top-level turn failed | high | none | — |

Allow `off`, `normal`, and `high` per event. A child agent's blocking request follows its root session's preference. Child completions and failures, individual tool results, retries and manual interruptions stay silent. Avoid duplicate deliveries across project locations. Never infer user activity or terminal focus.

## Architecture and alternatives

Ship one MIT-licensed TypeScript npm package, `opencode-session-push`, with native server and TUI parts. The server owns preferences, event handling, timers and delivery. The TUI invokes typed plugin RPC methods. Use the public event stream independently of phone registration. Keep a small delivery interface so another provider could be added later. Pushover is the only provider in the initial release.

An upstream contribution to a general Pushover notifier would have to preserve automatic delivery and verbose defaults. A standalone package makes explicit opt-in the primary interaction. A server-only command has limited feedback, and terminal-only delivery depends on a client. Combining server delivery and native terminal controls supports both long-running tasks and immediate feedback.

## Privacy and failure handling

Use environment variables `PUSHOVER_APP_TOKEN` and `PUSHOVER_USER_KEY`. Send directly via HTTPS to Pushover. Notifications have generic bodies and an optional session title, enabled by default. Titles can contain sensitive information. `includeSessionTitle: false` must remove them entirely. No prompt content, question text, commands, arguments, paths, tool output, raw errors or links. Never log notification contents or credentials. Use bounded network requests and report failures safely. Notifications must not interfere with a turn.

No remote access or approvals, pairing, additional services, custom templates, notification history, multi-provider routing or activity tracking. Exercise the real OpenCode plugin interfaces locally in isolation, with synthetic data and mocked delivery. Release and live testing require separate authorization.
