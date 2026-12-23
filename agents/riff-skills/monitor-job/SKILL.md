---
name: monitor-job
description: Follow an authorized build, download, experiment, queue or deployment through its requested stopping condition. Use when waiting for completion or a milestone is part of the task. Skip one-off status lookups.
---

# Monitor a job to its actual outcome

Identify the job, owner, start time, expected outputs and stop condition. Capture the original handle so that reconnecting does not create another job. Confirm whether the request concerns starting, checking now, or watching through completion.

Prefer native events or bounded polling appropriate to the observed duration. Work on independent authorized steps while waiting. Report meaningful milestones, changed estimates and concrete blockers. Base counts on completed units. Keep queued, running, stalled, failed, cancelled and finished separate.

If progress stops, inspect the last fresh event and relevant diagnostics. Distinguish a quiet running process from lost connectivity. Resume observation through the existing handle. Reconcile side effects before any retry.

At completion inspect the result that matters to the user, including any output files. A clean process exit alone may be insufficient. If observation cannot continue, identify the last confirmed state and remaining uncertainty. Never promise unattended monitoring that the host cannot provide.
