// 真实样本与扩充 fixture 测试。样本来源与 license 见 compat/fixtures/SOURCES.md。
// - elden-nightreign-master.json：GitHub 公开世界书（MIT）原样入库，77 条 character_book 形态条目。
// - st-structure-card.json：结构仿 SillyTavern 官方默认卡（AGPL 仓库，只取字段形态，文本自制）。
// - v3-card / mvu-ejs-card / large-world-150 / chinese-dense-world：自制扩充。

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCharacterCard,
  exportCharacterCardJson,
  exportCharacterCardPng,
  normalizeWorldBook,
  exportWorldBook,
} from '../compat/index.ts';
import { assemble } from '../engine/index.ts';
import { asJson, readFixtureJson } from './helpers.ts';

const msg = (content: string) => ({ role: 'user', content });

test('真实世界书（Elden Nightreign 77 条）：导入→导出与原文件深相等', () => {
  const original = readFixtureJson('elden-nightreign-master.json');
  const book = normalizeWorldBook(original);
  assert.equal(book.entries.length, 77);
  assert.deepEqual(asJson(exportWorldBook(book)), original, '导出不得注入原文件没有的默认字段');
  const reparsed = normalizeWorldBook(asJson(exportWorldBook(book)));
  assert.equal(reparsed.entries.length, 77);
});

test('真实世界书：组装命中与预算报告', () => {
  const book = normalizeWorldBook(readFixtureJson('elden-nightreign-master.json'));
  const result = assemble(book, [msg('Wylder crossed Limveld under the Nightlord shadow')], {
    budgetTokens: 2048,
  });
  assert.ok(result.report.hits.length >= 1, '应命中真实条目');
  assert.ok(result.report.totalTokens <= 2048);
  const tight = assemble(book, [msg('Limveld Wylder Nightlord Erdtree Grace')], { budgetTokens: 60 });
  assert.ok(tight.report.dropped.length >= 1, '紧预算必须显式报告 dropped');
  for (const d of tight.report.dropped) assert.ok(d.reason, 'dropped 带原因');
});

test('ST 结构卡：顶层 legacy 镜像字段与 extensions 运行时字段往返无损', () => {
  const original = readFixtureJson('st-structure-card.json');
  const { card, sourceFormat } = parseCharacterCard(original);
  assert.match(sourceFormat, /v3/);
  assert.equal(card.avatar, 'none', '顶层 legacy 字段保留');
  assert.equal(card.data.extensions.world, '雾海诸岛');
  // PNG 往返：ccv3 原卡深相等
  const png = exportCharacterCardPng(card);
  assert.deepEqual(parseCharacterCard(png).card, card);
  // JSON 导出降级 V2 信封，data 与顶层字段不丢
  const exported: any = asJson(exportCharacterCardJson(card));
  assert.equal(exported.spec, 'chara_card_v2');
  assert.deepEqual(exported.data, card.data);
  assert.equal(exported.avatar, 'none');
});

test('ST 结构卡 character_book：extensions 里的 selectiveLogic 被读到且导出不注入默认字段', () => {
  const { card } = parseCharacterCard(readFixtureJson('st-structure-card.json'));
  const book = normalizeWorldBook(card.data.character_book);
  const lamp = book.entries.find((e: any) => e.keys.includes('长明灯'));
  assert.ok(lamp, '长明灯条目');
  assert.equal(lamp.selectiveLogic, 2, 'selectiveLogic 在 entry.extensions 里（ST 形态）');
  assert.equal(lamp.scanDepth, 2);
  assert.deepEqual(asJson(exportWorldBook(book)), card.data.character_book, '世界书导出与原 character_book 深相等');
  // NOT_ANY：副键「熄灭」出现时不触发，不出现时触发
  const hit = assemble(book, [msg('长明灯的灯油还够吗')], { budgetTokens: 4096 });
  assert.ok(hit.report.hits.some((h: any) => h.entryId === String(lamp.id)));
  const blocked = assemble(book, [msg('长明灯快要熄灭了')], { budgetTokens: 4096 });
  assert.ok(!blocked.report.hits.some((h: any) => h.entryId === String(lamp.id)), 'NOT_ANY 副键命中应拦截');
});

test('V3 自制卡：assets/nickname/source/多语备注往返无损，正则键触发', () => {
  const original = readFixtureJson('v3-card.json');
  const { card } = parseCharacterCard(original);
  assert.equal(card.data.nickname, '砚先生');
  assert.equal(card.data.assets.length, 3);
  const png = exportCharacterCardPng(card);
  assert.deepEqual(parseCharacterCard(png).card, card, 'PNG ccv3 往返深相等');
  const book = normalizeWorldBook(card.data.character_book);
  assert.deepEqual(asJson(exportWorldBook(book)), card.data.character_book);
  const result = assemble(book, [msg('海图上标了暗礁7号的位置')], { budgetTokens: 4096 });
  assert.equal(result.report.hits.length, 2, '中文键与 /暗礁\\d+号/ 正则键都命中');
});

test('MVU/EJS 动态卡：只登记不执行，initvar 禁用条目不注入', () => {
  const { card, dynamicContent } = parseCharacterCard(readFixtureJson('mvu-ejs-card.json'));
  const kinds = new Set(dynamicContent.map((d: any) => d.kind));
  assert.ok(kinds.has('regex_scripts'), '登记 regex_scripts');
  assert.ok(kinds.has('ejs_template'), '登记 EJS 模板');
  assert.ok(kinds.has('variable_macro'), '登记 getvar 宏');
  assert.ok([...kinds].some((k) => String(k).includes('mvu')), '登记 MVU');
  // 动态内容原样保留在卡里（归档），导出不丢
  const exported: any = asJson(exportCharacterCardJson(card));
  assert.equal(exported.data.extensions.regex_scripts.length, 2);
  assert.ok(exported.data.extensions.tavern_helper.scripts.length >= 2);
  const book = normalizeWorldBook(card.data.character_book);
  const result = assemble(book, [msg('我想住店，驿站还有房吗')], { budgetTokens: 4096 });
  const hitIds = result.report.hits.map((h: any) => h.entryId);
  assert.ok(!hitIds.includes('0'), '[initvar] 禁用条目不注入');
  assert.ok(hitIds.includes('2'), '驿站设定条目正常触发');
});

test('大世界书 150 条：递归链与预算溢出确定性', () => {
  const original = readFixtureJson('large-world-150.json');
  const book = normalizeWorldBook(original);
  assert.equal(book.entries.length, 150);
  assert.deepEqual(asJson(exportWorldBook(book)), original, 'ST 字典形态导出深相等');
  const started = Date.now();
  const result = assemble(book, [msg('我到了地点000，想去邻岛看看')], {
    budgetTokens: 100000,
    maxRecursionDepth: 10,
  });
  const elapsed = Date.now() - started;
  assert.ok(result.report.hits.length >= 5, `递归链应展开多条，实际 ${result.report.hits.length}`);
  assert.ok(elapsed < 2000, `150 条组装应在 2s 内，实际 ${elapsed}ms`);
  const tight = assemble(book, [msg('地点000 地点001 地点002 地点003 地点004')], { budgetTokens: 80 });
  assert.ok(tight.report.totalTokens <= 80);
  assert.ok(tight.report.dropped.length >= 1, '溢出显式报告');
});

test('中文密集世界书：子串触发与 scan depth', () => {
  const book = normalizeWorldBook(readFixtureJson('chinese-dense-world.json'));
  assert.equal(book.entries.length, 30);
  const result = assemble(book, [msg('青冥宗的弟子提着长明灯穿过雾海')], { budgetTokens: 8192 });
  const names = result.report.hits.map((h: any) => h.name ?? '');
  assert.ok(result.report.hits.length >= 9, `三个中文键各 3 条应命中，实际 ${result.report.hits.length}`);
  assert.ok(names.some((n: string) => n.startsWith('青冥宗')));
  const none = assemble(book, [msg('今天天气不错，适合散步')], { budgetTokens: 8192 });
  assert.equal(none.report.hits.length, 0, '无关文本不误触发');
});
