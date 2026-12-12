# adapters — host adapter layer

The logic layer (compat/engine/tools/skills) is host-agnostic; each host gets one adapter directory that only does registration and shape conversion — no novel logic, and no importing host internal modules (only the host's public plugin surface).

| Adapter | Status |
|---|---|
| `dsh/` deepseek-harness | Tool registration / skills registration / context injection / approval-flow integration + exported `Config` Schemastery schema (loader validates the bundle patch `config:` block and fills defaults: `projectDir` `./novel-project`, `worldBudgetTokens` 2048, optional `skillsDir`) implemented (mock ctx + mock host load tests); API re-verified 2026-12-12 against zenxene/deepseek-harness master acf9e35753. Bundle layer in `dsh/bundle/cordis.patch.yml`; `@deepseek-ai/schemastery` is this adapter layer's only dependency, the logic layer stays zero-dependency. Not yet run inside a real dsh host |
| Rally | The three interfaces do not exist yet; the expected shape is in `surface/types.ts` (host-agnostic naming). Once the interfaces are finalized, add `rally/` here |

Red lines: canon proposal approval must go through a human (the host approval flow or an explicit decision); the adapter layer must not auto-approve. Context injection is limited to writing sessions and must not pollute ordinary conversation. The assembly report (including budget drops) must be inspectable.
