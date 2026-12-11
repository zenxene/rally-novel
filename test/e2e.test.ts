// 端到端测试：一期验收管线（architecture.md §7）——
// fixture 导入 -> 组装 -> 预览含来源 -> 导出 -> 再导入无损 -> 再组装结果一致。
// API 假设见 test/helpers.ts 头部。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCharacterCard,
  exportCharacterCardJson,
  exportCharacterCardPng,
  normalizeWorldBook,
  exportWorldBook,
} from '../compat/index.ts';
import { assemble, formatPreview } from '../engine/index.ts';
import {
  asJson,
  coreEntries,
  entryByContent,
  hitIds,
  msg,
  readFixtureJson,
  slotsText,
} from './helpers.ts';

const SCENE = [
  msg('雾潮将至，沈砚提着雾灯站在青冥宗山门前。', 'user'),
  msg('他望了一眼后山禁地的方向，没有说话，只是把灯芯拨亮了一分。', 'assistant'),
  msg('今晚巡灯，先去哪一座？', 'user'),
];
const OPTIONS = { budgetTokens: 4096, tokenBudget: 4096, scanDepth: 10, scan_depth: 10 };

test('端到端：导入 -> 组装 -> 预览 -> 导出 -> 再导入 -> 再组装', () => {
  // 1. 导入角色卡与世界书 fixture
  const { card, sourceFormat, dynamicContent } = parseCharacterCard(readFixtureJson('sample-card.json'));
  assert.match(String(sourceFormat).toLowerCase(), /v2/);
  assert.ok(dynamicContent.length >= 1, 'regex 脚本被登记为动态内容');
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  assert.equal(book.entries.length, 7);

  // 2. 组装一段中文上下文：constant + 青冥宗 + 沈砚 + 禁地（NOT 未触发副键）
  //    + 雾灯直接命中、长明灯递归命中；血月未提及不命中。
  const result = assemble(book, SCENE, OPTIONS);
  const hits = hitIds(result);
  const expectHit = (substr: string, label: string) => {
    const entry = entryByContent(book, substr);
    assert.ok(hits.has(String(entry.id)), `${label} 应命中`);
  };
  expectHit('灵气如潮汐', 'constant 世界观');
  expectHit('弟子分内门', '青冥宗');
  expectHit('灯匠之子', '沈砚');
  expectHit('封印尚存', '禁地（副键未出现）');
  expectHit('以鲸脂为芯', '雾灯');
  expectHit('供于宗门祖祠', '长明灯（递归）');
  const bloodMoon = entryByContent(book, '血月升起之夜');
  assert.ok(!hits.has(String(bloodMoon.id)), '血月未提及不应命中');
  assert.equal(result.report.dropped.length, 0, '预算充足时无丢弃');
  assert.ok(result.report.totalTokens <= result.report.budgetTokens);

  // slots 按 position 组织、带来源；内容确实进了槽位
  assert.ok(result.slots.length >= 1);
  for (const slot of result.slots) {
    assert.ok(slot.source, 'slot 带来源');
    assert.ok(slot.position !== undefined && slot.position !== null, 'slot 带 position');
  }
  assert.match(slotsText(result), /弟子分内门/);
  assert.match(slotsText(result), /供于宗门祖祠/, '递归命中的内容也进 slots');

  // 3. 预览可检视：命中内容/原因、token 预算都在
  const preview = formatPreview(result);
  assert.match(preview, /弟子分内门|青冥宗/, '预览含命中内容或标识');
  assert.match(preview, /4096/, '预览含预算');
  assert.match(preview, new RegExp(String(result.report.totalTokens)), '预览含实际 token 占用');

  // 4. 导出角色卡（JSON + PNG）与世界书，再导入无损
  const cardFromJson = parseCharacterCard(asJson(exportCharacterCardJson(card))).card;
  assert.deepEqual(cardFromJson.data.extensions, card.data.extensions, '卡 JSON 往返 extensions 无损');
  assert.equal(cardFromJson.data.name, '沈砚');

  const png = exportCharacterCardPng(card);
  const cardFromPng = parseCharacterCard(png instanceof Uint8Array ? png : new Uint8Array(png)).card;
  assert.deepEqual(cardFromPng.data.extensions, card.data.extensions, '卡 PNG 往返 extensions 无损');
  assert.equal(cardFromPng.data.character_book.entries.length, 2, 'PNG 往返 character_book 完整');

  const bookRoundTripped = normalizeWorldBook(asJson(exportWorldBook(book)));
  assert.deepEqual(coreEntries(bookRoundTripped), coreEntries(book), '世界书往返核心字段无损');

  // 5. 用往返后的世界书再组装：命中集合一致（id 保留时逐一相等）
  const result2 = assemble(bookRoundTripped, SCENE, OPTIONS);
  assert.deepEqual(
    [...hitIds(result2)].sort(),
    [...hits].sort(),
    '往返后组装命中集合一致',
  );
  assert.equal(result2.report.dropped.length, 0);
});

test('端到端（紧预算）：溢出在预览中显式可见，不静默', () => {
  const book = normalizeWorldBook(readFixtureJson('sample-world.json'));
  const tight = { budgetTokens: 200, tokenBudget: 200, scanDepth: 10 };
  const result = assemble(book, [msg('血月升起，沈砚站在青冥宗山门前。')], tight);
  assert.ok(result.report.dropped.length >= 1, '紧预算下应有 dropped');
  assert.ok(result.report.totalTokens <= 200, '不超预算');
  const preview = formatPreview(result);
  assert.match(preview, /drop|丢弃|溢出|超预算/i, '预览显式报告丢弃');
  for (const dropped of result.report.dropped) {
    assert.ok(dropped.reason, '每条 dropped 带原因');
    assert.ok(
      preview.includes(String(dropped.entryId)),
      `预览应定位 dropped 条目 ${dropped.entryId}`,
    );
  }
});
