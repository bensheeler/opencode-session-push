# Persistent setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Configure once and reuse across server launches.

**Architecture:** Resolve one credential pair at server setup. A local setup command builds the checkout and initializes a private file.

**Tech Stack:** Node 24, TypeScript, Bash, OpenCode V2.

**Spec:** [Persistent setup](../specs/2026-12-31-persistent-setup.md)

## Global Constraints
No real credentials, delivery, publication or runtime dependencies. Keep existing controls.

## Review Focus
Unsafe links or modes, partial environment overrides, malformed files, accidental overwrites and terminal echo.

### Task 1: Server and setup
- [x] Add failing tests for secure loading, precedence, repeat setup and secrecy. Run `npm test` to confirm failures.
- [x] Add `src/credentials.ts` for `~/.config/opencode-session-push/credentials.json` (0600), wire into `src/index.ts`, add `scripts/setup.sh` and document it in `README.md`. Complete environment pair wins; never combine sources.
- [x] Run `npm test`, `npm run typecheck`, `npm run build`, isolated smoke and commit.

### Task 2: Global activation
- [x] Verify isolated setup and restart with synthetic keys and confirm existing config lacks the checkout.
- [x] Add the checkout directory to the managed global plugin list. Verify the other entries remain intact and preserve unrelated changes.

Verification: 57 tests passed. The isolated host first reported unconfigured,
then ready with a synthetic pair, then retained opt-in on the third launch.
Both setup and a repeat update preserved the synthetic file. No live delivery.
