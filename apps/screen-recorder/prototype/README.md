# Screen Recorder UI prototype

唯一正式交互原型：`index.html`（R1.4 声音菜单增量）。直接浏览器打开，无服务器或安装依赖。历史恢复基线 `baseline.html`、`baseline-workbench.html` 保留；原始历史提交 `ca4b3d04ad1d148687499d031f259da56c15b602`。历史 R1.1 说明及审计可从 [基线提交](https://github.com/shopable-ai/opendesk/tree/e6865d985ec9d4280b9438b457a733f3892c2a24/apps/screen-recorder/prototype) 查阅。历史桌面示例的 SF Symbols 及第三方产品截图仅作参考，不作为发行素材；保留原有素材边界，使用 SVG 图标。无新增竞品品牌资源。

该 HTML 只模拟，不调用真实录制、音频、摄像头、截图、文件访问或定时任务；水印仅用户主动选取的本地图片进入本页内存。关闭/刷新即丢失所有模拟配置和记录。正式入口、OpenScreen 及 native-app.js 不受影响。

## 运行验收
从仓库根目录，在具备 Python 3、Playwright 和 Chromium 的环境执行：

```bash
python3 -m pip install playwright
python3 -m playwright install chromium
python3 apps/screen-recorder/prototype/verify-preview.py
```

若已有系统 Chromium，设置 `CHROMIUM_PATH` 指定可执行文件。浏览器测试直接加载同目录 index.html；禁止调用真实捕获。`OD_UI_EVIDENCE` 可覆盖默认 `.runtime/tests/screen-recorder-ui/`。其中生成 `index.html` 截图索引、代表性 PNG（数量以本次实际结果为准）、`test-results.json`（含 all_passed、实际通过断言、page_errors、Chromium 版本、被测原型 SHA-256）。断言失败则脚本非零退出，保留已生成证据。截图和日志不提交 Git。

R1.4 修改前的合并基线通过 181 项断言、生成 47 张截图，0 次页面异常。保留全屏镂空选区和录制中单行控制条，并复验选区错误、设置键盘焦点和真实 200% 浏览器缩放。VoiceOver、原生 UI 与获准实录按现有验收入口推进。

- UI-SPEC.md：功能状态、交互规范、竞品取舍。
- UI-AUDIT.md：18区域实际证据、八维评分、反方审计和边界。
- NEXT-UI.md：只补未完成 UI 缺陷；达到门槛再进入真实接入。
- ../NEXT.md：并行原生录制工作唯一正式入口，保持独立，不用模拟测试替代原生 Gate。

R1.4 声音入口默认提供四种模式的锚定菜单，点击直接生效；设备和音量进入“声音设置…”。新版本测试脚本已扩展但本次 Git 交付尚未执行，须复跑后更新 UI-AUDIT.md。二级窗口按 NEXT-UI.md 逐页优化。

声音默认打开锚定菜单，设备和模拟音量位于「声音设置…」；来源和自动停止采用短表单。旧 181 项基线与 R1.4 新增断言分别记录，正式录屏功能没有变更。

R1.4B 在涂鸦、提词、示例列表修正后逐个打开全部二级入口，246 项 Chromium 断言、73 张截图、零页面异常。逐页缺陷/评分见 UI-AUDIT；真实录制与设备功能保持独立。
