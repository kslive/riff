---
name: recover-progress
description: Recover a stalled authorized task after a failed attempt, missing prerequisite or interruption. Use when an agent can make further progress. Respect pauses and decisions only the user can make.
---

# Recover useful progress

Start from the last observed good state and the exact failure. Recheck resources that may have changed. Distinguish an unavailable capability from an incorrect path, stale assumption, permission boundary or transient failure.

Choose a target-specific test that can separate two plausible causes. Fix an obstacle introduced by your own approach before asking the user to compensate for it. Prefer a reversible alternative that preserves the requested outcome. Carry forward successful work and retry only the unconfirmed part.

For a timeout with possible external effects, inspect the destination or original receipt before any retry. Keep an unknown result explicit. Avoid repeating a failed approach without new evidence. Stop attempts when progress requires unavailable authority, exceeds a stated limit, or the user asks to pause.

If blocked, finish independent work and report what is confirmed, which exact step is blocked and the smallest decision or physical action required. Do not send the user to perform a routine check that you can safely perform yourself.
