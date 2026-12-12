import type { CharacterCard, CharxFile, ParseCharxResult } from "./types.ts";
export interface CharxLimits {
    /** Maximum number of zip entries (including directory entries). */
    maxEntries?: number;
    /** Maximum total uncompressed bytes across all files (zip-bomb guard). */
    maxTotalBytes?: number;
    /** Maximum uncompressed bytes for a single file. */
    maxFileBytes?: number;
}
/**
 * Parse a CHARX: card.json at the root is the character card (V3 canonical; V2/V1 are also tolerated on read),
 * and the remaining files are kept as-is. Any path/encryption/symlink/limit hit rejects the whole package.
 * Missing referenced assets are only reported (missingAssets), not rejected -- the spec allows apps to ignore unreachable assets.
 */
export declare function parseCharx(input: Uint8Array, limits?: CharxLimits): ParseCharxResult;
/** Whether this is a zip container (local file header signature); lets callers route CHARX vs PNG/JSON. */
export declare function isCharx(input: Uint8Array): boolean;
export interface ExportCharxOptions {
    /** Assets and accompanying files (other than card.json); merged with files/extraFiles, paths must not repeat. */
    assets?: CharxFile[];
    files?: CharxFile[];
    extraFiles?: CharxFile[];
    /** Zip entry timestamp; fixed at 1980-01-01 by default so export is deterministic. */
    date?: Date;
}
/**
 * Export a CHARX: card.json is written with the V3 envelope (V2/V1 input is upgraded to that envelope, with data and unknown fields kept as-is),
 * and assets/extraFiles are written back as-is. Paths go through the same validation as on import, and card.json must not be taken.
 */
export declare function exportCharx(card: CharacterCard, options?: ExportCharxOptions): Uint8Array;
