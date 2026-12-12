import type { NovelProject } from "../tools/project.ts";
export interface Disposable {
    dispose(): void;
}
/** Provided by the host: theme tokens, streaming rendering, work-surface/tab lifecycle. */
export interface HostSurfaceContext {
}
export interface SurfaceHandle {
    dispose(): void;
}
export interface HostSurfaceRegistry {
    registerSurface(def: {
        id: string;
        title: string;
        icon?: string;
        mount: (host: HostSurfaceContext) => SurfaceHandle;
    }): Disposable;
}
export interface HostToolRegistry {
    registerTool(def: {
        name: string;
        description: string;
        inputSchema: Record<string, unknown>;
        handler: (input: unknown) => Promise<unknown>;
    }): Disposable;
}
export interface HostContextAssemblerRegistry {
    registerAssembler(def: {
        id: string;
        assemble: (req: {
            chapter: number;
        }) => Promise<{
            text: string;
            report: unknown;
        }>;
    }): Disposable;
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
export declare function buildSurfaceModel(p: NovelProject): {
    title: string;
    chapters: {
        number: number;
        title: string;
        status: "draft" | "final";
    }[];
    outline: import("../index.ts").OutlineNode[];
    ledgerCounts: {
        characters: number;
        openForeshadows: number;
        timeline: number;
    };
    pendingProposals: string[];
};
