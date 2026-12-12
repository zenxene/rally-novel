import { type NovelProject } from "./project.ts";
import type { Issue } from "./types.ts";
export interface ReviewFinding {
    level: "error" | "warning";
    code: string;
    chapter: number;
    /** Location: paragraph number (1-based; 0 = whole chapter / ledger level), offset within the paragraph, excerpt of the original text. */
    location: {
        paragraph: number;
        offset: number;
        excerpt: string;
    };
    evidence: string;
    suggestion: string;
    refs: string[];
}
export interface ReviewOptions {
    /** Knowledge newly added by this chapter's proposal (passed in by the commit gate, avoiding false positives for "just learned it this chapter and said it aloud"). */
    extraKnowledge?: {
        characterId: string;
        fact: string;
    }[];
    /** Proper-name consistency glossary: canonical is authoritative; any variant occurrence is reported. */
    glossary?: {
        canonical: string;
        variants: string[];
    }[];
    /** Minimum duplicate-paragraph length (characters after normalization), default 20. */
    duplicateMinChars?: number;
}
export interface ReviewReport {
    chapter: number;
    findings: ReviewFinding[];
    errors: number;
    warnings: number;
}
/** Review one chapter: deterministic cross-check of text x ledger x outline. */
export declare function reviewChapter(p: NovelProject, chapter: number, opts?: ReviewOptions): ReviewReport;
/** Map into the commit gate's Issue shape. */
export declare const reviewIssues: (r: ReviewReport) => Issue[];
export declare function formatReview(r: ReviewReport): string;
