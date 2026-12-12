import type { CharacterStatus, ForeshadowStatus, Issue, Ledger } from "./types.ts";
export declare const canTransitionCharacter: (from: CharacterStatus, to: CharacterStatus) => boolean;
export declare const canTransitionForeshadow: (from: ForeshadowStatus, to: ForeshadowStatus) => boolean;
/** Deterministic validation: referential integrity, duplicates, state-field conflicts. */
export declare function validateLedger(ledger: Ledger, currentChapter?: number): Issue[];
export declare const findCharacter: (l: Ledger, idOrName: string) => import("./types.ts").Character | undefined;
