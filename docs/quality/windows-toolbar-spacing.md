# Windows 11 单行工具条边距验收

范围是 OpenDesk 默认的 Flow Runner 主工具条和「录制自动化」打开的 Recorder。两者使用深色单行布局。主列表、视频录屏器、竖排工具条和系统高对比边框分别验收。

## 目标

标题栏下沿到按钮上沿、按钮下沿到窗体底边、普通相邻按钮之间的净距均为 8 DIP。左右外缘到首尾热区各 10 DIP。按钮热区固定为 40 × 40 DIP。与 macOS 对比时按逻辑单位换算，忽略系统标题高度和窗体阴影。涂成内容底色的系统边框计入留白。

| Windows 缩放 | 上、下、相邻净距 | 单侧留白 | 按钮边长 |
|---|---:|---:|---:|
| 100% | 8 px | 10 px | 40 px |
| 125% | 10 px | 12 或 13 px | 50 px |
| 150% | 12 px | 15 px | 60 px |
| 200% | 16 px | 20 px | 80 px |

## 在交互桌面验证

从待测包打开 OpenDesk，核对版本和主进程对应的 UI 宿主。用 Windows UI Automation 取得该宿主两个顶层工具条的原生窗口句柄。区分同名的流程列表。将句柄分别赋给 `$flowHwnd` 和 `$recorderHwnd`，在仓库根目录的 PowerShell 运行以下只读检查。

```powershell
./tests/custom-ui/tools/check-toolbar-spacing.ps1 -Toolbar FlowRunner -WindowId $flowHwnd
./tests/custom-ui/tools/check-toolbar-spacing.ps1 -Toolbar Recorder -WindowId $recorderHwnd
```

- 默认工具条应检出 8 个和 10 个按钮，包含品牌按钮。开关、标签和分隔线不计入。每条各检查 4 对直接相邻的按钮。允许舍入误差 1 个物理像素。
- 在无其他内容的纯色背景上保留窗体局部截图，复核可见轮廓与实测热区一致。标题、关闭按钮和四角完整，不能通过缩小热区、隐藏按钮或裁边满足尺寸。
- 切换流程、运行和停止后复查。只用合成输入验证录制、暂停、继续和停止。悬停、禁用、开关切换、关窗重开及跨屏变更缩放后重复检查，确认间距稳定且按钮仍可操作。记录实测缩放与未测项，模拟尺寸单列。
