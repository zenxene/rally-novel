// rally-novel phase 1 pipeline demo: read fixture -> import -> assemble Chinese context -> print preview -> export round-trip checks.
// Run: npm run demo (node examples/demo.ts; Node >= 22.18 strips types natively)
// See the header of test/helpers.ts for API assumptions.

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

// 1. Import the fixture
const { card, sourceFormat, dynamicContent } = parseCharacterCard(readFixture('sample-card.json'));
const book = normalizeWorldBook(readFixture('sample-world.json'));
console.log(`Character card imported: ${card.data.name} (sourceFormat=${sourceFormat})`);
console.log(`Dynamic content registered: ${dynamicContent.length} items (registered only, never executed)`);
console.log(`World book imported: ${book.entries.length} entries`);
console.log('');

// 2. Assemble a Chinese context
const messages = [
  { role: 'user', content: '雾潮将至，沈砚提着雾灯站在青冥宗山门前。' },
  { role: 'assistant', content: '他望了一眼后山禁地的方向，没有说话，只是把灯芯拨亮了一分。' },
  { role: 'user', content: '今晚巡灯，先去哪一座？' },
];
const result = assemble(book, messages, { budgetTokens: 4096, scanDepth: 10 });
console.log('=== Assembly preview ===');
console.log(formatPreview(result));
console.log('');

// 3. Export round-trip checks
console.log('=== Export round-trip checks ===');
const cardFromJson = parseCharacterCard(asJson(exportCharacterCardJson(card))).card;
check('Character card JSON round-trip: name matches', cardFromJson.data.name === card.data.name);
check(
  'Character card JSON round-trip: unknown extension keys lossless',
  JSON.stringify(cardFromJson.data.extensions) === JSON.stringify(card.data.extensions),
);

const png = exportCharacterCardPng(card);
const pngBytes = png instanceof Uint8Array ? png : new Uint8Array(png);
check(
  'Character card PNG export: valid PNG signature',
  [...pngBytes.slice(0, 8)].join(',') === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].join(','),
);
const cardFromPng = parseCharacterCard(pngBytes).card;
check(
  'Character card PNG round-trip: unknown extension keys lossless',
  JSON.stringify(cardFromPng.data.extensions) === JSON.stringify(card.data.extensions),
);
check(
  'Character card PNG round-trip: character_book complete',
  cardFromPng.data.character_book.entries.length === card.data.character_book.entries.length,
);

const bookRoundTripped = normalizeWorldBook(asJson(exportWorldBook(book)));
check('World book round-trip: entry count matches', bookRoundTripped.entries.length === book.entries.length);
const coreOf = (b: any): string =>
  JSON.stringify(
    b.entries
      .map((e: any) => [e.keys, e.secondaryKeys, e.content, e.constant, e.enabled, e.insertionOrder])
      .sort((a: any, b2: any) => String(a[2]).localeCompare(String(b2[2]))),
  );
check('World book round-trip: core fields lossless', coreOf(bookRoundTripped) === coreOf(book));

const result2 = assemble(bookRoundTripped, messages, { budgetTokens: 4096, scanDepth: 10 });
const hitSet = (r: any): string => r.report.hits.map((h: any) => String(h.entryId)).sort().join(',');
check('Assembly after round-trip: hit set matches', hitSet(result2) === hitSet(result));

console.log('');
console.log(failures === 0 ? 'All checks passed.' : `${failures} checks failed.`);
if (failures > 0) process.exitCode = 1;
