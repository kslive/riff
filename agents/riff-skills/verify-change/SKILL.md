---
name: verify-change
description: Reproduce a reported bug, verify an authorized fix or test for a regression. Use before changing behavior and after the last relevant edit. Skip requests limited to explanation, visual critique or planning.
---

# Verify the fix against the failure

Choose the smallest reproduction that distinguishes the bug from the desired behavior. Record the input, version, relevant state, expected outcome and observed failure. Preserve a safe baseline before the first change. If reproduction fails, narrow the discrepancy and label remaining assumptions.

Check the identified cause against the failing case. For an authorized repair, prefer a change that preserves surrounding behavior. Where appropriate add a regression check that fails for the original reason and passes on the candidate. Keep the original assertion meaningful. Avoid weakening tests to obtain a pass.

Check the actual user path and one likely neighbor such as empty input, failure recovery, a second attempt, persistence or a boundary value. Run broader checks in proportion to impact. Repeat affected checks after the final relevant edit. Keep unrelated pre-existing failures distinct.

Report the failure, cause, effect of the change and observed checks. A successful build establishes compilation only. If a necessary environment is unavailable, state which claim cannot yet be verified.
