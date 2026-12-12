import { type AssembleResult } from "../engine/assemble.ts";
import type { NovelProject } from "./project.ts";
import { selectSummaries } from "./summary.ts";
import type { Character, Foreshadow, OutlineNode } from "./types.ts";
export interface Brief {
    chapter: number;
    outline: OutlineNode[];
    forbiddenReveals: string[];
    characters: Character[];
    openForeshadows: Foreshadow[];
    world?: AssembleResult;
    summaries: ReturnType<typeof selectSummaries>;
    previousEnding: string;
    totalTokens: number;
    text: string;
}
export interface BriefOptions {
    worldBudgetTokens?: number;
    summaryBudgetTokens?: number;
    endingChars?: number;
}
/** Pre-write brief: outline anchor + relevant ledger entries + world book assembly + rolling summaries + previous chapter ending. Inspectable and length-capped. */
export declare function buildBrief(p: NovelProject, chapter: number, opts?: BriefOptions): Brief;
