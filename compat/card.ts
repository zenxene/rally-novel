// 角色卡导入导出：PNG tEXt/iTXt/zTXt（chara=V2，ccv3=V3 优先）、纯 JSON V2/V3、V1 扁平升级。
// V2 为 canonical；V3 读入保留原卡，导出 JSON 降级 V2，导出 PNG 同时写 ccv3 原卡 + chara 降级版。
// extensions 与未知字段无损透传；动态内容（MVU/EJS/regex）只登记不执行。零运行时依赖。

import type { CharacterCard, DynamicFinding, ParseCardResult } from "./types.ts";

const SPEC_V2 = "chara_card_v2";
const SPEC_V3 = "chara_card_v3";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function isPlainObject(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as T;
  if (isPlainObject(value)) {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) out[k] = deepClone(v);
    return out as T;
  }
  return value;
}

function fail(reason: string): Error {
  return new Error(`parseCharacterCard: ${reason}`);
}

// ---------- base64（手工编解码，不依赖 Buffer/atob，容忍空白、urlsafe 与缺失 padding） ----------

const B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Encode(bytes: Uint8Array): string {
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

function base64Decode(text: string): Uint8Array {
  const cleaned = text.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (cleaned.length % 4 === 1) throw fail("base64 长度非法");
  const lookup = new Map<string, number>();
  for (let i = 0; i < B64_ALPHABET.length; i++) lookup.set(B64_ALPHABET[i], i);
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of cleaned) {
    const value = lookup.get(ch);
    if (value === undefined) throw fail(`base64 含非法字符 ${JSON.stringify(ch)}`);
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

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table.push(c >>> 0);
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const byte of bytes) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// ---------- DEFLATE inflate（供 zTXt / 压缩 iTXt；纯实现，不依赖 node:zlib） ----------

class BitReader {
  bytes: Uint8Array;
  pos: number;
  bitPos: number;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
    this.pos = 0;
    this.bitPos = 0;
  }
  read(count: number): number {
    let value = 0;
    for (let i = 0; i < count; i++) {
      if (this.pos >= this.bytes.length) throw fail("deflate 数据截断");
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
  alignToByte(): void {
    if (this.bitPos !== 0) {
      this.bitPos = 0;
      this.pos++;
    }
  }
}

interface Huffman {
  counts: number[];
  symbols: number[];
}

function buildHuffman(lengths: number[]): Huffman {
  const counts = new Array(16).fill(0);
  for (const len of lengths) counts[len]++;
  counts[0] = 0;
  const offsets = new Array(16).fill(0);
  for (let i = 1; i < 16; i++) offsets[i] = offsets[i - 1] + counts[i - 1];
  const symbols = new Array(lengths.filter((l) => l !== 0).length).fill(0);
  for (let sym = 0; sym < lengths.length; sym++) {
    if (lengths[sym] !== 0) symbols[offsets[lengths[sym]]++] = sym;
  }
  return { counts, symbols };
}

function decodeHuffman(reader: BitReader, huffman: Huffman): number {
  let code = 0;
  let first = 0;
  let index = 0;
  for (let len = 1; len <= 15; len++) {
    code |= reader.read(1);
    const count = huffman.counts[len];
    if (code - first < count) return huffman.symbols[index + (code - first)];
    index += count;
    first = (first + count) << 1;
    code <<= 1;
  }
  throw fail("deflate Huffman 编码非法");
}

const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

function inflate(data: Uint8Array): Uint8Array {
  const reader = new BitReader(data);
  const out: number[] = [];
  let finalBlock = false;
  while (!finalBlock) {
    finalBlock = reader.read(1) === 1;
    const blockType = reader.read(2);
    if (blockType === 0) {
      reader.alignToByte();
      if (reader.pos + 4 > data.length) throw fail("deflate stored block 截断");
      const len = data[reader.pos] | (data[reader.pos + 1] << 8);
      reader.pos += 4; // LEN + NLEN
      if (reader.pos + len > data.length) throw fail("deflate stored block 截断");
      for (let i = 0; i < len; i++) out.push(data[reader.pos++]);
    } else if (blockType === 1 || blockType === 2) {
      let litLengths: number[];
      let distLengths: number[];
      if (blockType === 1) {
        litLengths = [];
        for (let i = 0; i < 288; i++) litLengths.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
        distLengths = new Array(32).fill(5);
      } else {
        const hlit = reader.read(5) + 257;
        const hdist = reader.read(5) + 1;
        const hclen = reader.read(4) + 4;
        const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        const codeLengths = new Array(19).fill(0);
        for (let i = 0; i < hclen; i++) codeLengths[order[i]] = reader.read(3);
        const codeHuffman = buildHuffman(codeLengths);
        const allLengths: number[] = [];
        while (allLengths.length < hlit + hdist) {
          const sym = decodeHuffman(reader, codeHuffman);
          if (sym < 16) {
            allLengths.push(sym);
          } else if (sym === 16) {
            if (allLengths.length === 0) throw fail("deflate 重复长度无前值");
            const repeat = 3 + reader.read(2);
            const prev = allLengths[allLengths.length - 1];
            for (let i = 0; i < repeat; i++) allLengths.push(prev);
          } else if (sym === 17) {
            const repeat = 3 + reader.read(3);
            for (let i = 0; i < repeat; i++) allLengths.push(0);
          } else {
            const repeat = 11 + reader.read(7);
            for (let i = 0; i < repeat; i++) allLengths.push(0);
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
        } else if (sym === 256) {
          break;
        } else {
          const lengthIndex = sym - 257;
          if (lengthIndex >= LENGTH_BASE.length) throw fail("deflate 长度符号非法");
          const length = LENGTH_BASE[lengthIndex] + reader.read(LENGTH_EXTRA[lengthIndex]);
          const distSym = decodeHuffman(reader, distHuffman);
          if (distSym >= DIST_BASE.length) throw fail("deflate 距离符号非法");
          const dist = DIST_BASE[distSym] + reader.read(DIST_EXTRA[distSym]);
          if (dist > out.length) throw fail("deflate 回溯距离越界");
          for (let i = 0; i < length; i++) out.push(out[out.length - dist]);
        }
      }
    } else {
      throw fail("deflate block 类型非法");
    }
  }
  return new Uint8Array(out);
}

/** zlib 流（2 字节头 + deflate + Adler32）解压；也容忍裸 deflate。 */
function zlibInflate(data: Uint8Array): Uint8Array {
  if (data.length >= 2 && (data[0] & 0x0f) === 8 && ((data[0] << 8) | data[1]) % 31 === 0) {
    return inflate(data.subarray(2));
  }
  return inflate(data);
}

// ---------- PNG chunk 读写 ----------

interface PngChunk {
  type: string;
  data: Uint8Array;
  /** 含 length/type/data/crc 的原始字节，保留 chunk 时原样写回。 */
  raw: Uint8Array;
}

function isPng(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}

function parsePngChunks(bytes: Uint8Array): { chunks: PngChunk[]; trailing: Uint8Array } {
  if (!isPng(bytes)) throw fail("不是 PNG 文件（签名不匹配，可能是被转码/压缩剥掉了 tEXt chunk）");
  const chunks: PngChunk[] = [];
  let offset = 8;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw fail("PNG chunk 头截断");
    const length = ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0;
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const end = offset + 8 + length + 4;
    if (end > bytes.length) throw fail(`PNG chunk ${type} 数据截断`);
    chunks.push({ type, data: bytes.subarray(offset + 8, offset + 8 + length), raw: bytes.subarray(offset, end) });
    offset = end;
    if (type === "IEND") break;
  }
  return { chunks, trailing: bytes.subarray(offset) };
}

function buildChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + data.length + 4);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function latin1Decode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return out;
}

/** 从文本 chunk 提取 {keyword, text}；非文本 chunk 或结构非法返回 null。 */
function readTextChunk(chunk: PngChunk): { keyword: string; text: string } | null {
  const data = chunk.data;
  const nul = data.indexOf(0);
  if (nul < 0) return null;
  const keyword = latin1Decode(data.subarray(0, nul));
  if (chunk.type === "tEXt") {
    return { keyword, text: latin1Decode(data.subarray(nul + 1)) };
  }
  if (chunk.type === "zTXt") {
    if (nul + 1 >= data.length) return null;
    // data[nul + 1] 为压缩方法（0 = deflate）
    const inflated = zlibInflate(data.subarray(nul + 2));
    return { keyword, text: latin1Decode(inflated) };
  }
  if (chunk.type === "iTXt") {
    if (nul + 2 >= data.length) return null;
    const compressed = data[nul + 1] === 1;
    let pos = nul + 3; // 跳过 compression flag + method
    const langEnd = data.indexOf(0, pos);
    if (langEnd < 0) return null;
    pos = langEnd + 1;
    const translatedEnd = data.indexOf(0, pos);
    if (translatedEnd < 0) return null;
    pos = translatedEnd + 1;
    const raw = compressed ? zlibInflate(data.subarray(pos)) : data.subarray(pos);
    return { keyword, text: new TextDecoder("utf-8").decode(raw) };
  }
  return null;
}

function buildTextChunk(keyword: string, text: string): Uint8Array {
  const data = new Uint8Array(keyword.length + 1 + text.length);
  for (let i = 0; i < keyword.length; i++) data[i] = keyword.charCodeAt(i) & 0xff;
  for (let i = 0; i < text.length; i++) data[keyword.length + 1 + i] = text.charCodeAt(i) & 0xff;
  return buildChunk("tEXt", data);
}

/** 最小 1x1 透明 PNG（IHDR + IDAT stored zlib + IEND），供无 base 图时承载卡数据。 */
function minimalPngChunks(): Uint8Array[] {
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, 1); // width
  view.setUint32(4, 1); // height
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  const scanline = new Uint8Array([0, 0, 0, 0, 0]); // filter 0 + 透明像素
  const idat = new Uint8Array(2 + 5 + scanline.length + 4);
  idat[0] = 0x78;
  idat[1] = 0x01; // zlib 头（无压缩）
  idat[2] = 0x01; // stored block，final
  idat[3] = scanline.length & 0xff;
  idat[4] = (scanline.length >> 8) & 0xff;
  idat[5] = ~scanline.length & 0xff;
  idat[6] = (~scanline.length >> 8) & 0xff;
  idat.set(scanline, 7);
  new DataView(idat.buffer).setUint32(7 + scanline.length, adler32(scanline));
  return [buildChunk("IHDR", ihdr), buildChunk("IDAT", idat), buildChunk("IEND", new Uint8Array(0))];
}

// ---------- 卡对象校验与规范化 ----------

function strOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** V1 扁平字段升级为 V2 信封；未知顶层字段保留在信封外层，不销毁。 */
function upgradeV1(input: Record<string, any>): CharacterCard {
  const consumed = new Set([
    "name", "description", "personality", "scenario", "first_mes", "mes_example",
    "creator_notes", "creatorcomment", "creator_comment", "system_prompt",
    "post_history_instructions", "alternate_greetings", "tags", "creator",
    "character_version", "version", "character_book", "extensions",
    "nickname", "assets", "source", "group_only_greetings",
  ]);
  const card: Record<string, any> = {};
  for (const [k, v] of Object.entries(input)) {
    if (!consumed.has(k)) card[k] = deepClone(v);
  }
  const data: Record<string, any> = {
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
  if (input.character_book !== undefined) data.character_book = deepClone(input.character_book);
  for (const key of ["nickname", "assets", "source", "group_only_greetings"]) {
    if (input[key] !== undefined) data[key] = deepClone(input[key]);
  }
  card.spec = SPEC_V2;
  card.spec_version = "2.0";
  card.data = data;
  return card as CharacterCard;
}

/** 校验并规范化卡对象；返回卡与版本标记（"v1" 表示由扁平字段升级）。 */
function normalizeCardObject(input: unknown): { card: CharacterCard; version: "v1" | "v2" | "v3" } {
  if (!isPlainObject(input)) throw fail("角色卡不是 JSON 对象");
  if (input.spec === undefined && input.data === undefined) {
    if (typeof input.name !== "string" || input.name.trim() === "") {
      throw fail("缺少 spec/data 且无 V1 扁平 name 字段，不是可识别的角色卡");
    }
    return { card: upgradeV1(input), version: "v1" };
  }
  if (input.spec !== SPEC_V2 && input.spec !== SPEC_V3) {
    throw fail(`spec 不支持：${JSON.stringify(input.spec)}（期望 ${SPEC_V2} 或 ${SPEC_V3}）`);
  }
  if (!isPlainObject(input.data)) throw fail("data 缺失或不是对象");
  if (typeof input.data.name !== "string" || input.data.name.trim() === "") {
    throw fail("data.name 缺失或为空");
  }
  if (input.data.extensions !== undefined && !isPlainObject(input.data.extensions)) {
    throw fail("data.extensions 不是对象");
  }
  const card = deepClone(input) as CharacterCard;
  if (card.spec_version === undefined) card.spec_version = card.spec === SPEC_V3 ? "3.0" : "2.0";
  if (!isPlainObject(card.data.extensions)) card.data.extensions = {};
  return { card, version: card.spec === SPEC_V3 ? "v3" : "v2" };
}

/** V3 卡降级为 V2 canonical：改信封，data 与未知字段原样保留（含 V3 专有字段）。 */
function downgradeToV2(card: CharacterCard): CharacterCard {
  const out = deepClone(card);
  out.spec = SPEC_V2;
  out.spec_version = "2.0";
  if (!isPlainObject(out.data.extensions)) out.data.extensions = {};
  return out;
}

function parseCardJsonText(text: string, origin: string): { card: CharacterCard; version: "v1" | "v2" | "v3" } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (err) {
    throw fail(`${origin} JSON 解析失败：${err instanceof Error ? err.message : String(err)}`);
  }
  return normalizeCardObject(parsed);
}

/** tEXt 文本通常是 base64(UTF-8 JSON)；也容忍直接内嵌的 JSON 文本。 */
function parseCardTextChunk(text: string, keyword: string): { card: CharacterCard; version: "v1" | "v2" | "v3" } {
  const trimmed = text.trim();
  if (trimmed.startsWith("{")) return parseCardJsonText(trimmed, `${keyword} chunk`);
  let jsonText: string;
  try {
    jsonText = new TextDecoder("utf-8", { fatal: true }).decode(base64Decode(trimmed));
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("parseCharacterCard:")) throw err;
    throw fail(`${keyword} chunk 不是合法的 base64 UTF-8 JSON`);
  }
  return parseCardJsonText(jsonText, `${keyword} chunk`);
}

function parsePngCard(bytes: Uint8Array): ParseCardResult {
  const { chunks } = parsePngChunks(bytes);
  let chara: string | null = null;
  let ccv3: string | null = null;
  for (const chunk of chunks) {
    if (chunk.type !== "tEXt" && chunk.type !== "iTXt" && chunk.type !== "zTXt") continue;
    const entry = readTextChunk(chunk);
    if (!entry) continue;
    const keyword = entry.keyword.toLowerCase();
    if (keyword === "ccv3" && ccv3 === null) ccv3 = entry.text;
    if (keyword === "chara" && chara === null) chara = entry.text;
  }
  if (ccv3 !== null) {
    const { card } = parseCardTextChunk(ccv3, "ccv3");
    return { card, sourceFormat: "png-v3", dynamicContent: detectDynamicContent(card) };
  }
  if (chara !== null) {
    const { card, version } = parseCardTextChunk(chara, "chara");
    return { card, sourceFormat: version === "v3" ? "png-v3" : version === "v1" ? "png-v1" : "png-v2", dynamicContent: detectDynamicContent(card) };
  }
  throw fail("PNG 中未找到 chara/ccv3 文本 chunk（头像可能被转码/压缩剥掉了卡数据）");
}

/**
 * 解析角色卡：PNG 字节（ccv3 优先于 chara）、JSON 字符串或卡对象。
 * V1 扁平字段自动升级为 V2 信封；校验失败抛带原因的 Error。
 */
export function parseCharacterCard(input: Uint8Array | string | object): ParseCardResult {
  if (input instanceof Uint8Array) {
    if (isPng(input)) return parsePngCard(input);
    let text: string;
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(input);
    } catch {
      throw fail("字节输入既不是 PNG 也不是 UTF-8 JSON");
    }
    const { card, version } = parseCardJsonText(text, "字节输入");
    return { card, sourceFormat: `json-${version}`, dynamicContent: detectDynamicContent(card) };
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (trimmed.startsWith("data:") && trimmed.includes(";base64,")) {
      const bytes = base64Decode(trimmed.slice(trimmed.indexOf(";base64,") + 8));
      if (isPng(bytes)) return parsePngCard(bytes);
      throw fail("data URL 不是 PNG");
    }
    if (trimmed.startsWith("{")) {
      const { card, version } = parseCardJsonText(trimmed, "字符串输入");
      return { card, sourceFormat: `json-${version}`, dynamicContent: detectDynamicContent(card) };
    }
    // 容忍裸 base64(UTF-8 JSON) 字符串
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(base64Decode(trimmed));
      if (text.trim().startsWith("{")) {
        const { card, version } = parseCardJsonText(text, "base64 字符串输入");
        return { card, sourceFormat: `json-${version}`, dynamicContent: detectDynamicContent(card) };
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("JSON 解析失败")) throw err;
    }
    throw fail("字符串输入不是 JSON 角色卡");
  }
  if (isPlainObject(input)) {
    const { card, version } = normalizeCardObject(input);
    return { card, sourceFormat: `json-${version}`, dynamicContent: detectDynamicContent(card) };
  }
  throw fail(`不支持的输入类型：${typeof input}`);
}

/** 导出 V2 canonical JSON 对象；extensions 与未知字段无损保留，不改动入参。 */
export function exportCharacterCardJson(card: CharacterCard): object {
  const { card: normalized } = normalizeCardObject(card);
  return downgradeToV2(normalized);
}

/**
 * 导出 PNG 角色卡。无 basePng 时生成最小 1x1 PNG；有 base 时保留其余 chunk，
 * 替换/新增 chara tEXt。spec 为 v3 时同时写 ccv3 原卡与 chara 的 V2 降级版。
 */
export function exportCharacterCardPng(card: CharacterCard, basePng?: Uint8Array): Uint8Array {
  const { card: normalized } = normalizeCardObject(card);
  const encoder = new TextEncoder();
  const textChunks: Uint8Array[] = [];
  if (normalized.spec === SPEC_V3) {
    textChunks.push(buildTextChunk("ccv3", base64Encode(encoder.encode(JSON.stringify(normalized)))));
  }
  textChunks.push(buildTextChunk("chara", base64Encode(encoder.encode(JSON.stringify(downgradeToV2(normalized))))));

  if (basePng === undefined) {
    const [ihdr, idat, iend] = minimalPngChunks();
    return concatBytes([new Uint8Array(PNG_SIGNATURE), ihdr, ...textChunks, idat, iend]);
  }
  const { chunks, trailing } = parsePngChunks(basePng);
  const kept: Uint8Array[] = [];
  let iend: Uint8Array | null = null;
  for (const chunk of chunks) {
    if (chunk.type === "IEND") {
      iend = chunk.raw;
      continue;
    }
    if (chunk.type === "tEXt" || chunk.type === "iTXt" || chunk.type === "zTXt") {
      const entry = readTextChunk(chunk);
      const keyword = entry?.keyword.toLowerCase();
      if (keyword === "chara" || keyword === "ccv3") continue; // 旧卡数据替换掉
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

// ---------- 动态内容登记（只标注，不执行） ----------

const EJS_TEMPLATE_RE = /<%[\s\S]*?%>/;
const VARIABLE_MACRO_RE = /\{\{\s*(getvar|setvar|getglobalvar|setglobalvar|get_message_variable|set_message_variable|get_chat_variable|set_chat_variable|addvar|incvar|decvar)\b/i;

/**
 * 扫描卡内动态内容：extensions.regex_scripts、键名含 mvu/ejs、
 * 字符串含 EJS 模板 `<% %>` 或变量宏 `{{getvar`/`{{setvar` 等。
 * 只登记位置与类别，绝不执行其中任何脚本。
 */
export function detectDynamicContent(card: CharacterCard): DynamicFinding[] {
  const findings: DynamicFinding[] = [];
  const seen = new Set<string>();
  const visited = new WeakSet<object>();

  const add = (path: string, kind: string, detail: string): void => {
    const key = `${path}\u0000${kind}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ path, kind, detail });
  };

  const walk = (value: unknown, path: string): void => {
    if (typeof value === "string") {
      if (EJS_TEMPLATE_RE.test(value)) {
        add(path, "ejs_template", "字符串含 EJS 模板 <% %>，只登记不执行");
      }
      const macro = VARIABLE_MACRO_RE.exec(value);
      if (macro) {
        add(path, "variable_macro", `字符串含变量宏 {{${macro[1].toLowerCase()}，只登记不执行`);
      }
      return;
    }
    if (Array.isArray(value)) {
      if (visited.has(value)) return;
      visited.add(value);
      value.forEach((item, i) => walk(item, `${path}[${i}]`));
      return;
    }
    if (isPlainObject(value)) {
      if (visited.has(value)) return;
      visited.add(value);
      for (const [key, child] of Object.entries(value)) {
        const childPath = path === "" ? key : `${path}.${key}`;
        const lower = key.toLowerCase();
        if (lower === "regex_scripts") {
          const names = Array.isArray(child)
            ? child
                .map((s: any) => s?.scriptName ?? s?.name)
                .filter(Boolean)
                .join("、")
            : "";
          add(
            childPath,
            "regex_scripts",
            `extensions.regex_scripts 正则脚本${names ? `（${names}）` : ""}，只登记不执行`,
          );
        } else if (lower.includes("mvu")) {
          add(childPath, "mvu", `键名含 mvu（${key}），MVU 动态变量，只登记不执行`);
        } else if (lower.includes("ejs")) {
          add(childPath, "ejs", `键名含 ejs（${key}），EJS 动态模板，只登记不执行`);
        }
        walk(child, childPath);
      }
    }
  };

  walk(card, "");
  return findings;
}
