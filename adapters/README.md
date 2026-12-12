# adapters 宿主适配层

逻辑层（compat/engine/tools/skills）宿主无关；每个宿主一个适配目录，只做注册与形状转换，不写小说逻辑、不 import 宿主内部模块（只依赖宿主公开插件面）。

| 适配 | 状态 |
|---|---|
| `dsh/` deepseek-harness | 工具注册 / skills 发现清单 / context 注入 / 批准流对接已实现（mock ctx 测试）；API 以线上旧版为准，待本地最新版复核。bundle 草案在 `dsh/bundle/cordis.patch.yml` |
| Rally | 三接口尚不存在，期望形状见 `surface/types.ts`（宿主无关命名）；接口定型后在此加 `rally/` |

红线：canon 提议批准必须经人（宿主批准流或显式决定），适配层不得自动批准；context 注入仅限写作会话，不污染普通对话；组装报告（含预算丢弃）必须可检视。
