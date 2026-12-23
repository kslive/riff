---
name: review-diff
description: Review an existing change, merge request or proposed patch for concrete defects, omissions and regressions. Use for an independent review. Hold edits and external comments unless explicitly requested.
---

# Review the change against its promise

Establish the intended behavior, exact base, candidate revision and scope. Inspect the complete relevant change, callers and tests. Distinguish newly introduced defects from pre-existing behavior and stylistic preferences.

Seek concrete counterexamples. Check changed boundaries, data integrity, concurrent or repeated actions, error recovery, compatibility and previously supported flows as relevant. Validate high-impact concerns with a targeted safe reproduction or trace. Try to disprove an apparent defect before reporting it.

Lead with actionable findings ordered by user impact. For each, locate the relevant lines or object, give triggering conditions, expected and actual behavior, consequence and evidence. Separate uncertainty and missing coverage from confirmed defects. Merge duplicate symptoms with one cause.

If no actionable finding survives, say what was reviewed and where verification was limited. Recheck a revision that changed while reviewing. Review alone grants no permission to edit, post comments, approve or merge.
