---
name: limit-access
description: Design or check narrowly scoped access for a person, agent or integration. Use when permissions, reachable resources, shared outputs or isolation are the product requirements.
---

# Specify and verify the access boundary

State who needs to do what, on which resources, for how long, and what must remain private. Separate listing, reading, creating, modifying, executing and administering. Check both direct access and what a connected component can request on someone’s behalf.

Map each operation to an existing enforcement mechanism. Distinguish intended policy, configured controls and observed behavior. A model instruction or hidden button alone cannot enforce access. Prefer minimal privileges, explicit expiry, revocation and separate test identities where available.

Use authorized inspection and benign positive and negative checks with synthetic data or test resources. Confirm the required action works and an unrelated operation remains unavailable. Do not expose credentials, bypass restrictions or probe unrelated systems. Respect any planning-only limit.

Report the effective scope, unresolved trust dependencies, safe recovery or revocation path, and exactly what was verified. Avoid an unconditional assurance. A request to explain or design access grants no permission to enable it.
