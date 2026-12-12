# engine — assembly engine

Rally's take on World Info, and the core asset. Pure logic, deterministic, unit-testable.

Responsibilities: triggering (constant/keyed/vector-assisted with labeled sources), secondary-key logic, scan depth, insertion positions, token budget, recursive chaining, probability/grouping/timed effects; outputs assembly slots + an inspection report (hit reasons, token usage, overflow drop list).

Boundaries: no file reading, no model calls, no rewriting user messages — it only contributes setting slots. Budget overflow must be reported explicitly; silent dropping is forbidden. Deterministic triggering by default.
