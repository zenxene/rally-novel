# fixture 样本来源与 license

## 入库样本

| 文件 | 来源 | License | 说明 |
|---|---|---|---|
| `elden-nightreign-master.json` | https://github.com/jeremy-green/elden-ring-nightreign-lorebook `lorebooks/nightreign_master_complete.json` | MIT（Copyright (c) 2025 Jeremy Green） | 真实社区世界书原样入库，77 条 character_book 形态条目（keys/secondary_keys/insertion_order/enabled/position 字符串）。内容为 Elden Ring Nightreign 同人设定 |
| `st-structure-card.json` | 字段形态取自 SillyTavern 官方默认卡 Seraphina（https://github.com/SillyTavern/SillyTavern `default/content/default_Seraphina.png`，仓库 AGPL-3.0） | 文本全部自制，仅借字段结构 | 结构脱敏：顶层 legacy 镜像字段、extensions.talkativeness/world/depth_prompt、character_book 条目 extensions 里的 ST 运行时字段（selectiveLogic/scan_depth/case_sensitive 等）。AGPL 原卡不入库 |
| `sample-card.json` / `sample-world.json` | 自制 | — | 一期 fixture |
| `v3-card.json` | 自制，字段对齐 https://github.com/kwaroran/character-card-spec-v3 （MIT） | — | assets/nickname/source/group_only_greetings/creator_notes_multilingual/creation_date、条目 use_regex 与 @@depth 装饰行 |
| `mvu-ejs-card.json` | 自制，形态参考 MVU（MagVarUpdate）+ EJS 变量卡通行结构 | — | regex_scripts、tavern_helper 脚本、[initvar] 禁用条目、{{getvar}} 宏、EJS 模板；只登记不执行 |
| `large-world-150.json` | 自制生成 | — | 150 条 ST 字典形态，链式递归（地点NNN 邻岛引用），测预算/递归/性能 |
| `chinese-dense-world.json` | 自制生成 | — | 30 条中文关键词密集条目，测子串触发 |
| `sample-preset.json` | 自制，形态对齐 SillyTavern 预设（prompts + prompt_order） | — | marker 槽位、injection 槽位、停用槽位、采样参数、未知顶层字段、{{getvar}} 动态登记 |
| CHARX fixture（`test/charx.test.ts` 内独立构造） | 自制，结构对齐 https://github.com/kwaroran/character-card-spec-v3 SPEC_V3.md CHARX 节（MIT） | — | card.json 根目录、assets/background|emotion/images、根目录应用专有 JSON、stored+deflate 混合；恶意包（越界/符号链接/加密）同文件构造 |

## 只做本地验证、不入库的真实样本

- **SillyTavern 官方默认卡 Seraphina PNG + Eldoria 世界书**（AGPL-3.0 仓库）：本地跑导入→组装→导出→再导入，PNG ccv3 往返深相等、Eldoria 导出与原文件深相等。原文件不入库，结构已脱敏进 `st-structure-card.json`。
- **character-card-spec-v2**（https://github.com/malfoyslastname/character-card-spec-v2）：仓库无 LICENSE 文件，规范示例只作本地参照，不入库。
- **character-card-spec-v3**（MIT）：规范文本作字段参照，样本自制。

## 真实样本发现的兼容问题（已修复）

1. 世界书导出注入原文件没有的默认字段（selectiveLogic/caseSensitive/disable）：真实条目普遍省略这些字段，注入即破坏往返无损。改为默认值不注入。
2. ST character_book 把 selectiveLogic/case_sensitive/scan_depth 放在条目 `extensions` 里：规范化时顶层缺失须从 extensions 兜底读，否则副键逻辑被静默忽略；导出写回 extensions 原键，不在顶层重复注入。
3. ST 导出世界书 entries 是对象字典、character_book 是数组：导出保留原形态，不互转。
4. ST 官方卡顶层带 legacy 镜像字段（name/description/avatar/chat/create_date/talkativeness/fav/creatorcomment/tags）：解析与导出原样保留，PNG 同时含 chara（V2）与 ccv3（V3）双 chunk，ccv3 优先。
