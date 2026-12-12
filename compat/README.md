# compat 兼容层

角色卡 V2/V3、世界书、预设的导入导出。纯数据转换，无 UI、无运行时依赖，可独立测试。

职责：PNG `tEXt` chunk（`chara`/`ccv3`）与 JSON/CHARX 的读写；V2 canonical、V3 超集兼容；`extensions` 未知键无损透传；导入时静态/动态分离（设定入设定库、RP 文本归档、动态脚本只登记不执行、低置信 pending 待审）。

边界：不做触发判断（engine 的事）、不写台账（tools 的事）、不执行卡内任何脚本。验收：真实样本导入→导出往返无损，样本放 `fixtures/`（只放自制或授权样本，来源与 license 见 `fixtures/SOURCES.md`；AGPL/无 license 的真实样本只做本地验证，结构脱敏后入库）。

三期：`preset.ts` ST 预设兼容——prompts+prompt_order 槽位管线映射组装槽位，采样参数透传标注，动态内容只登记，导出无损。

CHARX（`charx.ts`）：zip 根目录 `card.json` + `assets/{type}/{images|audio|video|l2d|3d|ai|fonts|code|other}/`，卡内以 `embeded://path` 引用（规范拼写少一个 d，兼容读 `embedded://`/`__asset:`）。导入先全量校验中央目录再解压：路径越界/绝对/盘符/反斜杠/重复/符号链接/加密/超限整包拒绝；assets 引用缺失只报告。未引用文件与根目录应用专有 JSON 原样保留、导出无损写回；V2 卡导出 CHARX 时升 V3 信封。
