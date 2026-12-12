import Schema from "@deepseek-ai/schemastery";
import { type NovelProject } from "../../tools/project.ts";
import type { DshContext, DshToolDefinition } from "./types.ts";
export type { DshApproval, DshApprovalOutcome, DshContext, DshSkillRegistration, DshToolDefinition, DshToolExec } from "./types.ts";
/**
 * Plugin configuration contract (cordis.yml / bundle patch `config:` block).
 * Every field has a default, so installing the bundle and enabling it with
 * no config at all still loads; point `projectDir` at a real novel project
 * before calling the tools.
 */
export interface Config {
    /** Novel project directory (plain-text project: one Markdown file per chapter + bible/ + ledger JSON). */
    projectDir: string;
    /** World book assembly budget (tokens). */
    worldBudgetTokens: number;
    /** Override the skills directory (defaults to this package's skills/). */
    skillsDir?: string;
}
export declare const Config: Schema<Partial<Config>, Config>;
/** Programmatic options: the serializable Config plus host/test injection. */
export interface DshAdapterOptions extends Partial<Config> {
    /** Inject an already-loaded project instead of loading projectDir (tests / host-managed); not settable from cordis.yml. */
    getProject?: () => NovelProject;
}
/** Skills manifest: paths are relative to the package root. */
export declare const DSH_SKILLS: readonly [{
    readonly name: "novel-planner";
    readonly path: "skills/novel-planner/SKILL.md";
}, {
    readonly name: "novel-writer";
    readonly path: "skills/novel-writer/SKILL.md";
}, {
    readonly name: "novel-reviewer";
    readonly path: "skills/novel-reviewer/SKILL.md";
}];
export declare function createDshAdapter(opts: DshAdapterOptions): {
    tools: DshToolDefinition[];
    skills: readonly [{
        readonly name: "novel-planner";
        readonly path: "skills/novel-planner/SKILL.md";
    }, {
        readonly name: "novel-writer";
        readonly path: "skills/novel-writer/SKILL.md";
    }, {
        readonly name: "novel-reviewer";
        readonly path: "skills/novel-reviewer/SKILL.md";
    }];
    assembleContext: (req: {
        messages?: string[];
        chapter?: number;
        writing?: boolean;
    }) => {
        slots: never[];
        report: null;
    } | {
        slots: import("../../engine/assemble.ts").AssembleSlot[];
        report: {
            hits: import("../../engine/assemble.ts").AssembleHit[];
            dropped: import("../../engine/assemble.ts").AssembleDropped[];
            totalTokens: number;
            budgetTokens: number;
            scannedMessages: number;
        };
    };
    setWritingContext: (ctx: {
        chapter?: number;
        messages?: string[];
    } | null) => void;
    apply: (ctx: DshContext) => void;
    readonly lastAssemblyReport: unknown;
};
/** Cordis plugin entry (bundle row name `@rally/novel/adapters/dsh`). */
export declare const name = "rally-novel";
export declare const inject: string[];
export declare function apply(ctx: DshContext, config?: Partial<Config> & Pick<DshAdapterOptions, "getProject">): void;
export default createDshAdapter;
