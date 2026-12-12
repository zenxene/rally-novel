// Character card import/export: PNG tEXt/iTXt/zTXt (chara=V2, ccv3=V3 preferred), plain JSON V2/V3, V1 flat upgrade.
// V2 is canonical; a V3 card is kept as read, JSON export downgrades to V2, and PNG export writes both the ccv3 original and a chara downgrade.
// extensions and unknown fields pass through losslessly; dynamic content (MVU/EJS/regex) is only registered, never executed. Zero runtime dependencies.
const SPEC_V2 = "chara_card_v2";
const SPEC_V3 = "chara_card_v3";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function isPlainObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function deepClone(value) {
    if (Array.isArray(value))
        return value.map((item) => deepClone(item));
    if (isPlainObject(value)) {
        const out = {};
        for (const [k, v] of Object.entries(value))
            out[k] = deepClone(v);
        return out;
    }
    return value;
}
function fail(reason) {
    return new Error(`parseCharacterCard: ${reason}`);
}
// ---------- base64 (hand-rolled codec, no Buffer/atob; tolerates whitespace, urlsafe, and missing padding) ----------
const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function base64Encode(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 3) {
        const b0 = bytes[i];
        const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
        const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
        out += B64_ALPHABET[b0 >> 2];
        out += B64_ALPHABET[((b0 & 0x03) << 4) | (b1 >> 4)];
        out += i + 1 < bytes.length ? B64_ALPHABET[((b1 & 0x0f) << 2) | (b2 >> 6)] : "=";
        out += i + 2 < bytes.length ? B64_ALPHABET[b2 & 0x3f] : "=";
    }
    return out;
}
function base64Decode(text) {
    const cleaned = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
    if (cleaned.length % 4 === 1)
        throw fail("invalid base64 length");
    const lookup = new Map();
    for (let i = 0; i < B64_ALPHABET.length; i++)
        lookup.set(B64_ALPHABET[i], i);
    const bytes = [];
    let buffer = 0;
    let bits = 0;
    for (const ch of cleaned) {
        const value = lookup.get(ch);
        if (value === undefined)
            throw fail(`base64 contains an invalid character ${JSON.stringify(ch)}`);
        buffer = (buffer << 6) | value;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >> bits) & 0xff);
        }
    }
    return new Uint8Array(bytes);
}
// ---------- CRC32 / Adler32 ----------
const CRC_TABLE = (() => {
    const table = [];
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++)
            c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        table.push(c >>> 0);
    }
    return table;
})();
function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes)
        crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}
function adler32(bytes) {
    let a = 1;
    let b = 0;
    for (const byte of bytes) {
        a = (a + byte) % 65521;
        b = (b + a) % 65521;
    }
    return ((b << 16) | a) >>> 0;
}
// ---------- DEFLATE inflate (for zTXt / compressed iTXt; pure implementation, no node:zlib) ----------
class BitReader {
    bytes;
    pos;
    bitPos;
    constructor(bytes) {
        this.bytes = bytes;
        this.pos = 0;
        this.bitPos = 0;
    }
    read(count) {
        let value = 0;
        for (let i = 0; i < count; i++) {
            if (this.pos >= this.bytes.length)
                throw fail("deflate data is truncated");
            const bit = (this.bytes[this.pos] >> this.bitPos) & 1;
            value |= bit << i;
            this.bitPos++;
            if (this.bitPos === 8) {
                this.bitPos = 0;
                this.pos++;
            }
        }
        return value;
    }
    alignToByte() {
        if (this.bitPos !== 0) {
            this.bitPos = 0;
            this.pos++;
        }
    }
}
function buildHuffman(lengths) {
    const counts = new Array(16).fill(0);
    for (const len of lengths)
        counts[len]++;
    counts[0] = 0;
    const offsets = new Array(16).fill(0);
    for (let i = 1; i < 16; i++)
        offsets[i] = offsets[i - 1] + counts[i - 1];
    const symbols = new Array(lengths.filter((l) => l !== 0).length).fill(0);
    for (let sym = 0; sym < lengths.length; sym++) {
        if (lengths[sym] !== 0)
            symbols[offsets[lengths[sym]]++] = sym;
    }
    return { counts, symbols };
}
function decodeHuffman(reader, huffman) {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= 15; len++) {
        code |= reader.read(1);
        const count = huffman.counts[len];
        if (code - first < count)
            return huffman.symbols[index + (code - first)];
        index += count;
        first = (first + count) << 1;
        code <<= 1;
    }
    throw fail("invalid deflate Huffman code");
}
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
function inflate(data) {
    const reader = new BitReader(data);
    const out = [];
    let finalBlock = false;
    while (!finalBlock) {
        finalBlock = reader.read(1) === 1;
        const blockType = reader.read(2);
        if (blockType === 0) {
            reader.alignToByte();
            if (reader.pos + 4 > data.length)
                throw fail("deflate stored block is truncated");
            const len = data[reader.pos] | (data[reader.pos + 1] << 8);
            reader.pos += 4; // LEN + NLEN
            if (reader.pos + len > data.length)
                throw fail("deflate stored block is truncated");
            for (let i = 0; i < len; i++)
                out.push(data[reader.pos++]);
        }
        else if (blockType === 1 || blockType === 2) {
            let litLengths;
            let distLengths;
            if (blockType === 1) {
                litLengths = [];
                for (let i = 0; i < 288; i++)
                    litLengths.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
                distLengths = new Array(32).fill(5);
            }
            else {
                const hlit = reader.read(5) + 257;
                const hdist = reader.read(5) + 1;
                const hclen = reader.read(4) + 4;
                const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
                const codeLengths = new Array(19).fill(0);
                for (let i = 0; i < hclen; i++)
                    codeLengths[order[i]] = reader.read(3);
                const codeHuffman = buildHuffman(codeLengths);
                const allLengths = [];
                while (allLengths.length < hlit + hdist) {
                    const sym = decodeHuffman(reader, codeHuffman);
                    if (sym < 16) {
                        allLengths.push(sym);
                    }
                    else if (sym === 16) {
                        if (allLengths.length === 0)
                            throw fail("deflate repeat length has no previous value (重复)");
                        const repeat = 3 + reader.read(2);
                        const prev = allLengths[allLengths.length - 1];
                        for (let i = 0; i < repeat; i++)
                            allLengths.push(prev);
                    }
                    else if (sym === 17) {
                        const repeat = 3 + reader.read(3);
                        for (let i = 0; i < repeat; i++)
                            allLengths.push(0);
                    }
                    else {
                        const repeat = 11 + reader.read(7);
                        for (let i = 0; i < repeat; i++)
                            allLengths.push(0);
                    }
                }
                litLengths = allLengths.slice(0, hlit);
                distLengths = allLengths.slice(hlit, hlit + hdist);
            }
            const litHuffman = buildHuffman(litLengths);
            const distHuffman = buildHuffman(distLengths);
            for (;;) {
                const sym = decodeHuffman(reader, litHuffman);
                if (sym < 256) {
                    out.push(sym);
                }
                else if (sym === 256) {
                    break;
                }
                else {
                    const lengthIndex = sym - 257;
                    if (lengthIndex >= LENGTH_BASE.length)
                        throw fail("invalid deflate length symbol");
                    const length = LENGTH_BASE[lengthIndex] + reader.read(LENGTH_EXTRA[lengthIndex]);
                    const distSym = decodeHuffman(reader, distHuffman);
                    if (distSym >= DIST_BASE.length)
                        throw fail("invalid deflate distance symbol");
                    const dist = DIST_BASE[distSym] + reader.read(DIST_EXTRA[distSym]);
                    if (dist > out.length)
                        throw fail("deflate back-reference distance is out of bounds (越界)");
                    for (let i = 0; i < length; i++)
                        out.push(out[out.length - dist]);
                }
            }
        }
        else {
            throw fail("invalid deflate block type");
        }
    }
    return new Uint8Array(out);
}
/** Decompress a zlib stream (2-byte header + deflate + Adler32); bare deflate is also tolerated. */
function zlibInflate(data) {
    if (data.length >= 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0) {
        return inflate(data.subarray(2));
    }
    return inflate(data);
}
function isPng(bytes) {
    return bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}
function parsePngChunks(bytes) {
    if (!isPng(bytes))
        throw fail("not a PNG file (signature mismatch; the tEXt chunk may have been stripped by transcoding/compression)");
    const chunks = [];
    let offset = 8;
    while (offset < bytes.length) {
        if (offset + 8 > bytes.length)
            throw fail("PNG chunk header is truncated");
        const length = ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
        const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
        const end = offset + 8 + length + 4;
        if (end > bytes.length)
            throw fail(`PNG chunk ${type} data is truncated`);
        chunks.push({ type, data: bytes.subarray(offset + 8, offset + 8 + length), raw: bytes.subarray(offset, end) });
        offset = end;
        if (type === "IEND")
            break;
    }
    return { chunks, trailing: bytes.subarray(offset) };
}
function buildChunk(type, data) {
    const out = new Uint8Array(8 + data.length + 4);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    for (let i = 0; i < 4; i++)
        out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
}
function concatBytes(parts) {
    const total = parts.reduce((sum, p) => sum + p.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        out.set(part, offset);
        offset += part.length;
    }
    return out;
}
function latin1Decode(bytes) {
    let out = "";
    for (let i = 0; i < bytes.length; i += 8192) {
        out += String.fromCharCode(...bytes.subarray(i, i + 8192));
    }
    return out;
}
/** Extract {keyword, text} from a text chunk; returns null for non-text chunks or malformed structure. */
function readTextChunk(chunk) {
    const data = chunk.data;
    const nul = data.indexOf(0);
    if (nul < 0)
        return null;
    const keyword = latin1Decode(data.subarray(0, nul));
    if (chunk.type === "tEXt") {
        return { keyword, text: latin1Decode(data.subarray(nul + 1)) };
    }
    if (chunk.type === "zTXt") {
        if (nul + 1 >= data.length)
            return null;
        // data[nul + 1] is the compression method (0 = deflate)
        const inflated = zlibInflate(data.subarray(nul + 2));
        return { keyword, text: latin1Decode(inflated) };
    }
    if (chunk.type === "iTXt") {
        if (nul + 2 >= data.length)
            return null;
        const compressed = data[nul + 1] === 1;
        let pos = nul + 3; // skip compression flag + method
        const langEnd = data.indexOf(0, pos);
        if (langEnd < 0)
            return null;
        pos = langEnd + 1;
        const translatedEnd = data.indexOf(0, pos);
        if (translatedEnd < 0)
            return null;
        pos = translatedEnd + 1;
        const raw = compressed ? zlibInflate(data.subarray(pos)) : data.subarray(pos);
        return { keyword, text: new TextDecoder("utf-8").decode(raw) };
    }
    return null;
}
function buildTextChunk(keyword, text) {
    const data = new Uint8Array(keyword.length + 1 + text.length);
    for (let i = 0; i < keyword.length; i++)
        data[i] = keyword.charCodeAt(i) & 0xff;
    for (let i = 0; i < text.length; i++)
        data[keyword.length + 1 + i] = text.charCodeAt(i) & 0xff;
    return buildChunk("tEXt", data);
}
/** Minimal 1x1 transparent PNG (IHDR + IDAT stored zlib + IEND), to carry card data when there is no base image. */
function minimalPngChunks() {
    const ihdr = new Uint8Array(13);
    const view = new DataView(ihdr.buffer);
    view.setUint32(0, 1); // width
    view.setUint32(4, 1); // height
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // color type RGBA
    const scanline = new Uint8Array([0, 0, 0, 0, 0]); // filter 0 + transparent pixel
    const idat = new Uint8Array(2 + 5 + scanline.length + 4);
    idat[0] = 0x78;
    idat[1] = 0x01; // zlib header (no compression)
    idat[2] = 0x01; // stored block, final
    idat[3] = scanline.length & 0xff;
    idat[4] = (scanline.length >> 8) & 0xff;
    idat[5] = ~scanline.length & 0xff;
    idat[6] = (~scanline.length >> 8) & 0xff;
    idat.set(scanline, 7);
    new DataView(idat.buffer).setUint32(7 + scanline.length, adler32(scanline));
    return [buildChunk("IHDR", ihdr), buildChunk("IDAT", idat), buildChunk("IEND", new Uint8Array(0))];
}
// ---------- card object validation and normalization ----------
function strOrEmpty(value) {
    return typeof value === "string" ? value : "";
}
/** Upgrade V1 flat fields to a V2 envelope; unknown top-level fields are kept outside the envelope, not destroyed. */
function upgradeV1(input) {
    const consumed = new Set([
        "name", "description", "personality", "scenario", "first_mes", "mes_example",
        "creator_notes", "creatorcomment", "creator_comment", "system_prompt",
        "post_history_instructions", "alternate_greetings", "tags", "creator",
        "character_version", "version", "character_book", "extensions",
        "nickname", "assets", "source", "group_only_greetings",
    ]);
    const card = {};
    for (const [k, v] of Object.entries(input)) {
        if (!consumed.has(k))
            card[k] = deepClone(v);
    }
    const data = {
        name: input.name,
        description: strOrEmpty(input.description),
        personality: strOrEmpty(input.personality),
        scenario: strOrEmpty(input.scenario),
        first_mes: strOrEmpty(input.first_mes),
        mes_example: strOrEmpty(input.mes_example),
        creator_notes: strOrEmpty(input.creator_notes ?? input.creatorcomment ?? input.creator_comment),
        system_prompt: strOrEmpty(input.system_prompt),
        post_history_instructions: strOrEmpty(input.post_history_instructions),
        alternate_greetings: Array.isArray(input.alternate_greetings) ? deepClone(input.alternate_greetings) : [],
        tags: Array.isArray(input.tags) ? deepClone(input.tags) : typeof input.tags === "string" && input.tags ? [input.tags] : [],
        creator: strOrEmpty(input.creator),
        character_version: strOrEmpty(input.character_version ?? input.version),
        extensions: isPlainObject(input.extensions) ? deepClone(input.extensions) : {},
    };
    if (input.character_book !== undefined)
        data.character_book = deepClone(input.character_book);
    for (const key of ["nickname", "assets", "source", "group_only_greetings"]) {
        if (input[key] !== undefined)
            data[key] = deepClone(input[key]);
    }
    card.spec = SPEC_V2;
    card.spec_version = "2.0";
    card.data = data;
    return card;
}
/** Validate and normalize a card object; returns the card and a version tag ("v1" means upgraded from flat fields). */
function normalizeCardObject(input) {
    if (!isPlainObject(input))
        throw fail("character card is not a JSON object");
    if (input.spec === undefined && input.data === undefined) {
        if (typeof input.name !== "string" || input.name.trim() === "") {
            throw fail("missing spec/data and no V1 flat name field; not a recognizable character card");
        }
        return { card: upgradeV1(input), version: "v1" };
    }
    if (input.spec !== SPEC_V2 && input.spec !== SPEC_V3) {
        throw fail(`unsupported spec: ${JSON.stringify(input.spec)} (expected ${SPEC_V2} or ${SPEC_V3})`);
    }
    if (!isPlainObject(input.data))
        throw fail("data is missing or is not an object");
    if (typeof input.data.name !== "string" || input.data.name.trim() === "") {
        throw fail("data.name is missing or empty");
    }
    if (input.data.extensions !== undefined && !isPlainObject(input.data.extensions)) {
        throw fail("data.extensions is not an object");
    }
    const card = deepClone(input);
    if (card.spec_version === undefined)
        card.spec_version = card.spec === SPEC_V3 ? "3.0" : "2.0";
    if (!isPlainObject(card.data.extensions))
        card.data.extensions = {};
    return { card, version: card.spec === SPEC_V3 ? "v3" : "v2" };
}
/** Downgrade a V3 card to V2 canonical: change the envelope, keep data and unknown fields as-is (including V3-only fields). */
function downgradeToV2(card) {
    const out = deepClone(card);
    out.spec = SPEC_V2;
    out.spec_version = "2.0";
    if (!isPlainObject(out.data.extensions))
        out.data.extensions = {};
    return out;
}
function parseCardJsonText(text, origin) {
    let parsed;
    try {
        parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
    }
    catch (err) {
        throw fail(`${origin} JSON parse failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    return normalizeCardObject(parsed);
}
/** tEXt text is usually base64(UTF-8 JSON); directly embedded JSON text is also tolerated. */
function parseCardTextChunk(text, keyword) {
    const trimmed = text.trim();
    if (trimmed.startsWith("{"))
        return parseCardJsonText(trimmed, `${keyword} chunk`);
    let jsonText;
    try {
        jsonText = new TextDecoder("utf-8", { fatal: true }).decode(base64Decode(trimmed));
    }
    catch (err) {
        if (err instanceof Error && err.message.startsWith("parseCharacterCard:"))
            throw err;
        throw fail(`${keyword} chunk is not valid base64 UTF-8 JSON`);
    }
    return parseCardJsonText(jsonText, `${keyword} chunk`);
}
function parsePngCard(bytes) {
    const { chunks } = parsePngChunks(bytes);
    let chara = null;
    let ccv3 = null;
    for (const chunk of chunks) {
        if (chunk.type !== "tEXt" && chunk.type !== "iTXt" && chunk.type !== "zTXt")
            continue;
        const entry = readTextChunk(chunk);
        if (!entry)
            continue;
        const keyword = entry.keyword.toLowerCase();
        if (keyword === "ccv3" && ccv3 === null)
            ccv3 = entry.text;
        if (keyword === "chara" && chara === null)
            chara = entry.text;
    }
    if (ccv3 !== null) {
        const { card } = parseCardTextChunk(ccv3, "ccv3");
        return { card, sourceFormat: "png-v3", dynamicContent: detectDynamicContent(card) };
    }
    if (chara !== null) {
        const { card, version } = parseCardTextChunk(chara, "chara");
        return { card, sourceFormat: version === "v3" ? "png-v3" : version === "v1" ? "png-v1" : "png-v2", dynamicContent: detectDynamicContent(card) };
    }
    throw fail("no chara/ccv3 text chunk found in the PNG (the avatar may have been transcoded/compressed, stripping the card data)");
}
/**
 * Parse a character card: PNG bytes (ccv3 preferred over chara), a JSON string, or a card object.
 * V1 flat fields are upgraded to a V2 envelope automatically; validation failure throws an Error with the reason.
 */
export function parseCharacterCard(input) {
    if (input instanceof Uint8Array) {
        if (isPng(input))
            return parsePngCard(input);
        let text;
        try {
            text = new TextDecoder("utf-8", { fatal: true }).decode(input);
        }
        catch {
            throw fail("byte input is neither PNG nor UTF-8 JSON");
        }
        const { card, version } = parseCardJsonText(text, "byte input");
        return { card, sourceFormat: `json-${version}`, dynamicContent: detectDynamicContent(card) };
    }
    if (typeof input === "string") {
        const trimmed = input.trim();
        if (trimmed.startsWith("data:") && trimmed.includes(";base64,")) {
            const bytes = base64Decode(trimmed.slice(trimmed.indexOf(";base64,") + 8));
            if (isPng(bytes))
                return parsePngCard(bytes);
            throw fail("data URL is not a PNG");
        }
        if (trimmed.startsWith("{")) {
            const { card, version } = parseCardJsonText(trimmed, "string input");
            return { card, sourceFormat: `json-${version}`, dynamicContent: detectDynamicContent(card) };
        }
        // Tolerate a bare base64(UTF-8 JSON) string
        try {
            const text = new TextDecoder("utf-8", { fatal: true }).decode(base64Decode(trimmed));
            if (text.trim().startsWith("{")) {
                const { card, version } = parseCardJsonText(text, "base64 string input");
                return { card, sourceFormat: `json-${version}`, dynamicContent: detectDynamicContent(card) };
            }
        }
        catch (err) {
            if (err instanceof Error && err.message.includes("JSON parse failed"))
                throw err;
        }
        throw fail("string input is not a JSON character card");
    }
    if (isPlainObject(input)) {
        const { card, version } = normalizeCardObject(input);
        return { card, sourceFormat: `json-${version}`, dynamicContent: detectDynamicContent(card) };
    }
    throw fail(`unsupported input type: ${typeof input}`);
}
/** Export a V2 canonical JSON object; extensions and unknown fields are kept losslessly, and the argument is not mutated. */
export function exportCharacterCardJson(card) {
    const { card: normalized } = normalizeCardObject(card);
    return downgradeToV2(normalized);
}
/**
 * Export a PNG character card. Without basePng, generate a minimal 1x1 PNG; with a base, keep its other chunks
 * and replace/add the chara tEXt. When spec is v3, write both the ccv3 original and the chara V2 downgrade.
 */
export function exportCharacterCardPng(card, basePng) {
    const { card: normalized } = normalizeCardObject(card);
    const encoder = new TextEncoder();
    const textChunks = [];
    if (normalized.spec === SPEC_V3) {
        textChunks.push(buildTextChunk("ccv3", base64Encode(encoder.encode(JSON.stringify(normalized)))));
    }
    textChunks.push(buildTextChunk("chara", base64Encode(encoder.encode(JSON.stringify(downgradeToV2(normalized))))));
    if (basePng === undefined) {
        const [ihdr, idat, iend] = minimalPngChunks();
        return concatBytes([new Uint8Array(PNG_SIGNATURE), ihdr, ...textChunks, idat, iend]);
    }
    const { chunks, trailing } = parsePngChunks(basePng);
    const kept = [];
    let iend = null;
    for (const chunk of chunks) {
        if (chunk.type === "IEND") {
            iend = chunk.raw;
            continue;
        }
        if (chunk.type === "tEXt" || chunk.type === "iTXt" || chunk.type === "zTXt") {
            const entry = readTextChunk(chunk);
            const keyword = entry?.keyword.toLowerCase();
            if (keyword === "chara" || keyword === "ccv3")
                continue; // replace the old card data
        }
        kept.push(chunk.raw);
    }
    return concatBytes([
        new Uint8Array(PNG_SIGNATURE),
        ...kept,
        ...textChunks,
        iend ?? buildChunk("IEND", new Uint8Array(0)),
        trailing,
    ]);
}
// ---------- dynamic content registration (annotated only, never executed) ----------
const EJS_TEMPLATE_RE = /<%[\s\S]*?%>/;
const VARIABLE_MACRO_RE = /\{\{\s*(getvar|setvar|getglobalvar|setglobalvar|get_message_variable|set_message_variable|get_chat_variable|set_chat_variable|addvar|incvar|decvar)\b/i;
/**
 * Scan the card for dynamic content: extensions.regex_scripts, key names containing mvu/ejs,
 * and strings containing an EJS template `<% %>` or a variable macro such as `{{getvar`/`{{setvar`.
 * Only the location and kind are registered; no script in it is ever executed.
 */
export function detectDynamicContent(card) {
    const findings = [];
    const seen = new Set();
    const visited = new WeakSet();
    const add = (path, kind, detail) => {
        const key = `${path}\u0000${kind}`;
        if (seen.has(key))
            return;
        seen.add(key);
        findings.push({ path, kind, detail });
    };
    const walk = (value, path) => {
        if (typeof value === "string") {
            if (EJS_TEMPLATE_RE.test(value)) {
                add(path, "ejs_template", "string contains an EJS template <% %>; registered only, not executed");
            }
            const macro = VARIABLE_MACRO_RE.exec(value);
            if (macro) {
                add(path, "variable_macro", `string contains the variable macro {{${macro[1].toLowerCase()}; registered only, not executed`);
            }
            return;
        }
        if (Array.isArray(value)) {
            if (visited.has(value))
                return;
            visited.add(value);
            value.forEach((item, i) => walk(item, `${path}[${i}]`));
            return;
        }
        if (isPlainObject(value)) {
            if (visited.has(value))
                return;
            visited.add(value);
            for (const [key, child] of Object.entries(value)) {
                const childPath = path === "" ? key : `${path}.${key}`;
                const lower = key.toLowerCase();
                if (lower === "regex_scripts") {
                    const names = Array.isArray(child)
                        ? child
                            .map((s) => s?.scriptName ?? s?.name)
                            .filter(Boolean)
                            .join(", ")
                        : "";
                    add(childPath, "regex_scripts", `extensions.regex_scripts regex scripts${names ? ` (${names})` : ""}; registered only, not executed`);
                }
                else if (lower.includes("mvu")) {
                    add(childPath, "mvu", `key name contains mvu (${key}); MVU dynamic variables, registered only, not executed`);
                }
                else if (lower.includes("ejs")) {
                    add(childPath, "ejs", `key name contains ejs (${key}); EJS dynamic template, registered only, not executed`);
                }
                walk(child, childPath);
            }
        }
    };
    walk(card, "");
    return findings;
}
