// rally-novel 一期管线演示：读 fixture -> 导入 -> 组装中文上下文 -> 打印预览 -> 导出往返校验。
// 运行：npm run demo（node examples/demo.ts，Node >= 22.18 原生剥离类型）
// API 假设见 test/helpers.ts 头部。

import { readFileSync } from 'node:fs';
import {
  parseCharacterCard,
  exportCharacterCardJson,
  exportCharacterCardPng,
  normalizeWorldBook,
  exportWorldBook,
} from '../compat/index.ts';
import { assemble, formatPreview } from '../engine/index.ts';

function readFixture(name: string): any {
  return JSON.parse(readFileSync(new URL(`../compat/fixtures/${name}`, import.meta.url), 'utf8'));
}

function asJson(value: any): any {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

let failures = 0;
function check(label: string, ok: boolean): void {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures += 1;
}

// 1. 导入 fixture
const { card, sourceFormat, dynamicContent } = parseCharacterCard(readFixture('sample-card.json'));
const book = normalizeWorldBook(readFixture('sample-world.json'));
console.log(`角色卡导入：${card.data.name}（sourceFormat=${sourceFormat}）`);
console.log(`动态内容登记：${dynamicContent.length} 项（只登记不执行）`);
console.log(`世界书导入：${book.entries.length} 条`);
console.log('');

// 2. 组装一段中文上下文
const messages = [
  { role: 'user', content: '雾潮将至，沈砚提着雾灯站在青冥宗山门前。' },
  { role: 'assistant', content: '他望了一眼后山禁地的方向，没有说话，只是把灯芯拨亮了一分。' },
  { role: 'user', content: '今晚巡灯，先去哪一座？' },
];
const result = assemble(book, messages, { budgetTokens: 4096, scanDepth: 10 });
console.log('=== 组装预览 ===');
console.log(formatPreview(result));
console.log('');

// 3. 导出往返校验
console.log('=== 导出往返校验 ===');
const cardFromJson = parseCharacterCard(asJson(exportCharacterCardJson(card))).card;
check('角色卡 JSON 往返：name 一致', cardFromJson.data.name === card.data.name);
check(
  '角色卡 JSON 往返：extensions 未知键无损',
  JSON.stringify(cardFromJson.data.extensions) === JSON.stringify(card.data.extensions),
);

const png = exportCharacterCardPng(card);
const pngBytes = png instanceof Uint8Array ? png : new Uint8Array(png);
check(
  '角色卡 PNG 导出：合法 PNG 签名',
  [...pngBytes.slice(0, 8)].join(',') === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].join(','),
);
const cardFromPng = parseCharacterCard(pngBytes).card;
check(
  '角色卡 PNG 往返：extensions 未知键无损',
  JSON.stringify(cardFromPng.data.extensions) === JSON.stringify(card.data.extensions),
);
check(
  '角色卡 PNG 往返：character_book 完整',
  cardFromPng.data.character_book.entries.length === card.data.character_book.entries.length,
);

const bookRoundTripped = normalizeWorldBook(asJson(exportWorldBook(book)));
check('世界书往返：条目数一致', bookRoundTripped.entries.length === book.entries.length);
const coreOf = (b: any): string =>
  JSON.stringify(
    b.entries
      .map((e: any) => [e.keys, e.secondaryKeys, e.content, e.constant, e.enabled, e.insertionOrder])
      .sort((a: any, b2: any) => String(a[2]).localeCompare(String(b2[2]))),
  );
check('世界书往返：核心字段无损', coreOf(bookRoundTripped) === coreOf(book));

const result2 = assemble(bookRoundTripped, messages, { budgetTokens: 4096, scanDepth: 10 });
const hitSet = (r: any): string => r.report.hits.map((h: any) => String(h.entryId)).sort().join(',');
check('往返后组装：命中集合一致', hitSet(result2) === hitSet(result));

console.log('');
console.log(failures === 0 ? '全部校验通过。' : `${failures} 项校验失败。`);
if (failures > 0) process.exitCode = 1;
