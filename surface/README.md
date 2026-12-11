# surface 写作工作面

注册进 Rally tab 工作面的写作界面：章节树、编辑器、设定库、组装预览。

职责：呈现与交互；组装预览把 engine 的检视报告可视化（命中原因、预算、丢弃清单）。

边界：复用 Rally 基础设施（主题 token、流式渲染、安静设计法则），不自创控件体系；不直接改台账，经 tools；不做组装判断，经 engine。

## 二期状态

仅 `types.ts` 接口定义（Rally 三接口期望形状）与 `buildSurfaceModel` 最小原型投影。Rally 三接口尚不存在，未接入，不假装已接入。
