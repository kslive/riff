---
name: measure-improvement
description: Measure or optimize runtime, latency, throughput, memory use or quality with comparable trials. Use for empirical performance claims. Skip a purely hypothetical estimate.
---

# Measure improvements against the same workload

Define the desired outcome, units and non-negotiable quality condition first. Distinguish time to first useful output, sustained speed, single-request latency, aggregate throughput and capacity. Match the user’s actual priority.

Capture a baseline using the relevant hardware, software version, inputs, concurrency and cache state. Keep warm and cold trials separate. Use repeats with comparable conditions. Interleave baseline and candidate where drift matters. Avoid disturbing live workloads outside the task's scope. Record failures and timeouts.

Validate outputs with an appropriate correctness test. Include representative and difficult cases. If a faster configuration loses quality or breaks a required feature, report the tradeoff. Treat it as ineligible when the requirement is mandatory.

Show baseline and candidate, sample count, median, spread and absolute or relative change. Label tail estimates with limited samples. Preserve the fastest verified configuration and its constraints. Keep deployment as a distinct authorized step. When measurements disagree, isolate the changed factor before claiming improvement.
