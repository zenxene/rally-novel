import type { Summaries } from "./types.ts";
/** Summary generation is injected by an external model; the tool only handles storage and budget. */
export interface Summarizer {
    summarizeChapter(input: {
        chapter: number;
        text: string;
    }): Promise<string> | string;
    compressGlobal?(input: {
        global: string;
        recent: string[];
    }): Promise<string> | string;
}
export declare function setChapterSummary(s: Summaries, chapter: number, summary: string): void;
/** Select summaries within budget: global summary first, then most recent chapters; dropped ones are listed explicitly. */
export declare function selectSummaries(s: Summaries, budgetTokens: number, beforeChapter?: number): {
    picked: {
        chapter: number | "global";
        summary: string;
        tokens: number;
    }[];
    dropped: number[];
    totalTokens: number;
    budgetTokens: number;
};
/** When chapter summaries exceed the token threshold, ask the external model to compress them into the global summary and drop the oldest chapter summaries. */
export declare function compactSummaries(s: Summaries, summarizer: Summarizer, maxChapterTokens: number): Promise<boolean>;
