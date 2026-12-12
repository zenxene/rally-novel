import type { NovelProject } from "./project.ts";
import type { FactChange, FactExtractor, Issue, Ledger, Proposal } from "./types.ts";
/** Review gate: deterministic consistency checks on the ledger (after the proposal is applied). */
export declare function reviewConsistency(ledger: Ledger, currentChapter: number): Issue[];
/** Validate a proposal: evidence must be a verbatim quote from this chapter's text; apply to a copy and run the gate, without touching canon. */
export declare function validateProposal(p: NovelProject, chapter: number, changes: FactChange[]): Issue[];
/** Post-write commit proposal: only registers the proposal; does not change canon or write the ledger to disk. */
export declare function proposeCommit(p: NovelProject, chapter: number, extractor: FactExtractor): Promise<{
    proposal: Proposal;
    issues: Issue[];
}>;
/** Only after human approval does it enter canon and get written to disk; approval is refused while the gate has errors (warnings may be waved through by a human). */
export declare function approveProposal(p: NovelProject, proposalId: string): Issue[];
export declare function rejectProposal(p: NovelProject, proposalId: string): void;
