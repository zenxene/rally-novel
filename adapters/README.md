# adapters — host adapter layer

The logic layer (compat/engine/tools/skills) is host-agnostic; each host gets one adapter directory that only does registration and shape conversion — no novel logic, and no importing host internal modules (only the host's public plugin surface).

| Adapter | Status |
|---|---|
| `dsh/` deepseek-harness | Tool registration / skills discovery manifest / context injection / approval-flow integration implemented (mock ctx tests); API follows the older online version, still to be re-checked against the latest local version. Bundle draft in `dsh/bundle/cordis.patch.yml` |
| Rally | The three interfaces do not exist yet; the expected shape is in `surface/types.ts` (host-agnostic naming). Once the interfaces are finalized, add `rally/` here |

Red lines: canon proposal approval must go through a human (the host approval flow or an explicit decision); the adapter layer must not auto-approve. Context injection is limited to writing sessions and must not pollute ordinary conversation. The assembly report (including budget drops) must be inspectable.
