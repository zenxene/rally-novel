import type { WorldBook } from "../compat/types.ts";
export interface AssembleOptions {
    /** Absolute token budget; takes precedence over budgetPercent and book.tokenBudget. */
    budgetTokens?: number;
    /** Budget as a fraction of contextTokens (e.g. 0.25 = 25%); must be given together with contextTokens. */
    budgetPercent?: number;
    contextTokens?: number;
    tokenEstimator?: (text: string) => number;
    /** Global scan depth: scan the most recent N messages. An entry's scanDepth overrides it. */
    scanDepth?: number;
    /** Maximum recursion rounds (a direct hit is depth 0); default 3. */
    maxRecursionSteps?: number;
    /** Alias of maxRecursionSteps. */
    maxRecursionDepth?: number;
    /** Whether to recursively scan activated entries' content. Defaults to book.recursiveScanning, then to on. */
    recursive?: boolean;
}
export interface AssembleSlot {
    position: string | number;
    content: string;
    /** Source entry id. */
    source: string;
    name?: string;
}
export interface AssembleHit {
    entryId: string;
    name?: string;
    reason: string;
    tokens: number;
    position: string | number;
    insertionOrder: number;
    /** 0 = direct hit; >=1 = which recursion round hit it. */
    depth: number;
}
export interface AssembleDropped {
    entryId: string;
    name?: string;
    reason: string;
    tokens: number;
}
export interface AssembleResult {
    slots: AssembleSlot[];
    report: {
        hits: AssembleHit[];
        dropped: AssembleDropped[];
        totalTokens: number;
        /** Infinity when there is no budget cap. */
        budgetTokens: number;
        scannedMessages: number;
    };
}
/** Default estimate: a CJK character is about 1 token, the rest about chars/4, rounded up. */
export declare function estimateTokens(text: string): number;
export declare function assemble(book: WorldBook, inputMessages: (string | {
    content: string;
})[], options?: AssembleOptions): AssembleResult;
export declare function formatPreview(result: AssembleResult): string;
