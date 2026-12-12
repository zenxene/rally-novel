// Host-agnostic surface interface shapes + minimal prototype.
// Two hosts: Rally (the three interfaces await implementation in the host itself) and deepseek-harness (adapters/dsh already wires up
// tools/skills/context/approval flow; the surface tab is still to do). Naming is not bound to either host.
import type { NovelProject } from "../tools/project.ts";

export interface Disposable { dispose(): void }
/** Provided by the host: theme tokens, streaming rendering, work-surface/tab lifecycle. */
export interface HostSurfaceContext { /* injected by the host; shape narrowed by each adapter layer */ }
export interface SurfaceHandle { dispose(): void }
export interface HostSurfaceRegistry {
  registerSurface(def: { id: string; title: string; icon?: string;
    mount: (host: HostSurfaceContext) => SurfaceHandle }): Disposable;
}
export interface HostToolRegistry {
  registerTool(def: { name: string; description: string;
    inputSchema: Record<string, unknown>;
    handler: (input: unknown) => Promise<unknown> }): Disposable;
}
export interface HostContextAssemblerRegistry {
  registerAssembler(def: { id: string;
    assemble: (req: { chapter: number }) => Promise<{ text: string; report: unknown }> }): Disposable;
}
/** @deprecated Old Rally-specific name, kept as a compatibility alias; new code should use the Host* names. */
export type SurfaceHost = HostSurfaceContext;
/** @deprecated See HostSurfaceRegistry. */
export type SurfaceRegistry = HostSurfaceRegistry;
/** @deprecated See HostToolRegistry. */
export type ToolRegistry = HostToolRegistry;
/** @deprecated See HostContextAssemblerRegistry. */
export type ContextAssemblerRegistry = HostContextAssemblerRegistry;

/** Minimal prototype: project the project into a model the work surface can render (chapter tree / ledger counts / proposals awaiting review). Pure function, no UI. */
export function buildSurfaceModel(p: NovelProject) {
  return {
    title: p.meta.title,
    chapters: p.chapters.map(c=>({ number: c.number, title: c.title, status: c.status })),
    outline: p.outline,
    ledgerCounts: {
      characters: p.ledger.characters.length,
      openForeshadows: p.ledger.foreshadows.filter(f=>f.status==="open").length,
      timeline: p.ledger.timeline.length,
    },
    pendingProposals: p.proposals.filter(x=>x.status==="pending").map(x=>x.id),
  };
}
