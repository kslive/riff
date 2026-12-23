---
name: exercise-ui
description: Try a working UI, device or simulator, follow a real interaction, or let the user see an already running build. Distinguish viewing, testing and launching. Skip purely static layout critique.
---

# Exercise the user’s actual path

Separate a request to see an existing run, a request to test it, and permission to build or launch. Locate the intended host, target, version and active session using the supported controls. For a viewing-only request, offer the authorized existing view. Avoid starting another instance, changing the device or substituting a desktop.

For an authorized test, define the expected observable transition. Reproduce the actual tap, keyboard or navigation path with suitable test data. Inspect the resulting state. Where relevant, verify persistence after reopening, back navigation, repeated activation or recovery from failure. Avoid destructive actions on real data.

Use accessible views or permitted screenshots and recordings to demonstrate the path. Separate a running process, a visible screen, a successful interaction and a working user handoff. A stream request alone does not establish that the user can see it.

Report where the check ran, what changed and which parts remain unobserved. Label any simulator substitution and require an actual device check when the task specifically demands one.
