import type { Chapter, Ledger, OutlineNode, Proposal, Summaries } from "./types.ts";
import type { WorldBook } from "../compat/types.ts";
export interface ProjectMeta {
    title: string;
    author?: string;
    createdAt: string;
    version: 1;
}
export interface NovelProject {
    dir: string;
    meta: ProjectMeta;
    chapters: Chapter[];
    outline: OutlineNode[];
    ledger: Ledger;
    summaries: Summaries;
    proposals: Proposal[];
    bible: Record<string, string>;
    worldBook?: WorldBook;
}
export declare function initProject(dir: string, title: string, author?: string): NovelProject;
export declare function serializeChapter(c: Chapter): string;
export declare function parseChapter(text: string): Chapter;
/** Save all plain-text state. Canon (the ledger) should only be modified via an approved proposal before calling this. */
export declare function saveProject(p: NovelProject): void;
export declare function loadProject(dir: string): NovelProject;
export declare const getChapter: (p: NovelProject, n: number) => Chapter | undefined;
export declare function upsertChapter(p: NovelProject, c: Chapter): void;
