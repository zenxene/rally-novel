import type { CharacterCard, DynamicFinding, ParseCardResult } from "./types.ts";
/**
 * Parse a character card: PNG bytes (ccv3 preferred over chara), a JSON string, or a card object.
 * V1 flat fields are upgraded to a V2 envelope automatically; validation failure throws an Error with the reason.
 */
export declare function parseCharacterCard(input: Uint8Array | string | object): ParseCardResult;
/** Export a V2 canonical JSON object; extensions and unknown fields are kept losslessly, and the argument is not mutated. */
export declare function exportCharacterCardJson(card: CharacterCard): object;
/**
 * Export a PNG character card. Without basePng, generate a minimal 1x1 PNG; with a base, keep its other chunks
 * and replace/add the chara tEXt. When spec is v3, write both the ccv3 original and the chara V2 downgrade.
 */
export declare function exportCharacterCardPng(card: CharacterCard, basePng?: Uint8Array): Uint8Array;
/**
 * Scan the card for dynamic content: extensions.regex_scripts, key names containing mvu/ejs,
 * and strings containing an EJS template `<% %>` or a variable macro such as `{{getvar`/`{{setvar`.
 * Only the location and kind are registered; no script in it is ever executed.
 */
export declare function detectDynamicContent(card: CharacterCard): DynamicFinding[];
