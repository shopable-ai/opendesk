# OpenDesk Screen Recorder

Script App 版本 0.17.0-dev。macOS 通过 OpenScreen v2.4.0 录制全屏、区域或指定窗口的 H.264 MP4，也可通过系统录制保存全屏或区域 MOV。待命控制台提供来源和录制设置，录制过程中显示紧凑状态和停止入口。

## Windows 11 x64 便携包

Windows 包需要 OpenDesk 2.25.0 和配套 UI 宿主。保留完整目录，双击 `opendesk-desktop.exe`。首次显示控制台需要几秒钟。点击「录制来源 → 窗口」，把指针移到可见的目标窗口并单击，确认控制台显示正确标题后点击「开始录制」。浮栏左侧可暂停、继续和停止。保存后点击「打开视频」或「打开目录」。默认位置为 `%USERPROFILE%\Videos\OpenDesk Screen Recorder`。「录制设置 → 保存」可指定已存在的本地绝对目录，留空恢复默认。视频列表只显示当前目录。关闭控制台后可再次双击 EXE 唤回同一实例，彻底退出使用录屏菜单。

窗口录制优先使用 Windows Graphics Capture，无法取帧时可退回同一窗口的 PrintWindow。Media Foundation 生成 H.264 MP4，默认静音。请保持目标窗口展开，最小化会中断录制。GPU、受保护或不响应的窗口可能无法录制。帧率是请求上限，受绘制速度和编码负载影响。整屏和区域按屏幕像素取景，浮栏与其他窗口可能入镜。引擎通过截图能力检查后，可将指定窗口、整屏或区域保存为 PNG。排除窗口、标注和全局快捷键等尚不可用。待命和设置保留系统标题栏。录制、暂停和继续时仅显示紧凑控制条，可拖动六点手柄调整位置。构建、接口与故障恢复见 [Windows 桥接程序](windows-bridge/README.md)。

「声音」按本机设备和 AAC 编码能力提供系统声音、麦克风或混合录制。系统声音来自默认输出设备，包括其他应用。麦克风可选设备并调节增益，设置会保留。录制前请核对当前音源。「摄像头」可选择设备、形状、位置和大小。画中画默认关闭，开始录制时才打开所选设备。暂停会释放摄像头并停止音频采集，继续时重新打开。设备权限在 Windows 设置的隐私和安全性中管理。上述音视频设备功能仍待真机验证。

## macOS 开发态使用

从仓库根目录运行，要求 OpenDesk Runtime 2.13.0 或更新版本及同批 macOS UI Host。首次构建使用完整 Xcode 和当前 macOS SDK。FFmpeg 与 Python 用于开发验证。

```bash
apps/screen-recorder/openscreen-bridge/build.sh --helper-source .runtime/screen-recorder/openscreen
./dist/opendesk app validate apps/screen-recorder --json
./dist/opendesk app doctor apps/screen-recorder --json
./dist/opendesk permissions status --json --feature desktop-automation
./dist/opendesk -app apps/screen-recorder -console-mode script
```

控制台显示当前录制对象、输出格式和声音状态。点击「开始录制」后查看状态和计时，点击「停止」等待保存完成。默认保存到 `~/Movies/OpenDesk Screen Recorder/`，保存后可打开成片或目录。可在「录制设置」调整指针和保存位置。缺少屏幕录制权限时，点「打开系统设置」，允许后返回控制台点「重新检查」。

Monterey 上需要支持 macOS 12 的 OpenDesk Runtime 2.13.0 或更新版本、随包 UI Host，以及该 Runtime 身份的屏幕录制授权。OpenScreen 无法启动时，应用自动选择无声的系统 MOV，来源可选全屏或区域。MP4、单独窗口捕获、暂停、系统音频、麦克风和摄像头依赖 OpenScreen。用从仓库根目录启动的 `-app` 开发入口可直接加载录屏源码。安装 ZIP 后可从兼容 OpenDesk 的菜单打开录屏小应用，步骤见 [通过 ZIP 分发和安装](../../docs/api/script-app-packaging.md#通过-zip-分发和安装)。

待命控制台右上角的三横线打开「录屏菜单」，可进入定时录制、排除窗口和视频列表。待命时点击控制台上的 × 可收起窗口。录制或暂停时，点击浮窗最右侧收起至菜单栏图标可暂时收起录制浮窗。点击 macOS 菜单栏录屏状态项的打开命令或再次启动应用，会唤回同一窗口并保留状态。录制和暂停期间，状态菜单提供暂停／继续和停止并保存。倒计时可在浮栏取消。选择「退出」会先尝试停止并保存，保存失败时显示提示和可用的恢复入口。

主控制台和录制浮栏的宽高由应用管理。拖动控制台标题区或浮栏六点手柄可移动窗口。手动录制默认直接开始，可在「录制设置 → 录制 → 开始前倒计时」选择 3、5 或 10 秒。倒计时期间可点击「取消」。录制时用绿色圆点和已录时长提示状态。暂停时用琥珀色暂停标记和冻结的计时提示状态，左侧暂停按钮原位切换为继续。辅助技术可读到「录制中」或「已暂停」。左侧红色方块用于停止并保存。Tab 和 Shift+Tab 在可用控件间移动，按空格或回车执行当前操作，Esc 关闭当前菜单或对话框，也可取消倒计时。全局快捷键可在「录制设置」中启用。

点击「选择区域」打开 AppKit 选区。在所选显示器上录制固定的矩形，其他窗口移入框内也会入镜。确认选区后，控制台保留当前录制格式。MP4 会核对实际裁剪边界和录制控件的排除状态。使用系统 MOV 时，录制栏固定在选区外，需要预留可见空间。空间不足时请缩小选区。

点击「录制来源 → 自定义区域 → 按窗口选区域」，再点选桌面上的窗口。选区框会贴合窗口在屏幕内的边界。拖动框内可移动整块选区，拖动边或角可调整大小。跨屏窗口会以窗口覆盖面积最大的显示器为准。点「使用选区」应用区域，或按 Esc 保留原来源和格式。回到控制台后点击「开始录制」，即可录制调整后的框内画面。

点击「录制来源 → 窗口」直接进入桌面点选。将鼠标移到目标窗口上，高亮后单击。控制台会显示选中的窗口与本次 MP4 格式，点击「开始录制」才会录制。仅录制选中的窗口，其他窗口遮挡时仍可录制。需要把独立弹窗、菜单或浮窗一并录入时，请选择区域。按 Esc 可取消。取消选区或选窗会保留上次来源和格式，并恢复控制台焦点。选定窗口在开录前消失时，需要重新选择。

控制台、设置按钮和桌面点选使用系统箭头。绘图、拖动和区域调整时，光标会提示对应操作。「显示鼠标指针」控制成片是否显示录制时的系统光标。

「声音」打开锚定原生菜单。选择可用音源后立即保存，当前音源显示对勾。「声音设置…」在独立窗口内编辑音源、麦克风设备及音量百分比。点击「应用」保存，取消、Esc 或关闭设置窗口会放弃草稿。

普通录制由用户手动停止。需要限制时长时，在待命控制台左下角点击「自动停止」，为下一次手动录制设置时长。计时从引擎确认开录后开始，暂停期间不计时。开录成功即用掉这次设置，录完后恢复关闭。MP4 提供暂停和继续，并按系统能力提供系统声音、麦克风或混合声音。macOS「定时录制」可新建、编辑、停用和移除单次或每日任务，时长为 1–720 分钟。启用时须确认当前来源，定时任务以无声模式录制。任务保留在列表中，重新启动后须重新授权启用。错过的任务不会补录。每日任务按本地时间运行，夏令时跳过的时间不补录，重复的时间只取第一次。当前 Finder 实录状态及尚待接通的工具见 [NEXT.md](NEXT.md)。Windows 另行验收。

手动录制画中画时，先选择 MP4，打开「摄像头」，启用并授权后选择设备、圆形或 4:3 矩形、四角位置和画面宽度（15–45%），再点「应用」。摄像头默认关闭，首次开启预设为右下角 24% 圆形。布局预览使用当前录制来源的比例。开始录制时会复查授权、设备和形状支持，再用 ScreenCaptureKit 和 AVFoundation 同时采集屏幕与摄像头，将画中画写入同一条 MP4 视频轨道。切换到 MOV 后，手动录制须先关闭摄像头或改回 MP4。定时录制不启用摄像头。

## 本地脚本与业务接口

从仓库根目录运行交互式脚本会调用 AppKit 选择器和确认框，使用系统录屏备用路径。

```bash
./dist/opendesk -ui -script apps/screen-recorder/native-record.mjs -console-mode script
```

有结构化输入的可信本地执行可指定 `confirmed`、`target`、`durationSeconds`（1–1800）、`showCursor` 与可选 `engine`。全屏和区域需要真实的 `displayIndex` 和 `displayId`。区域另需 `x`、`y`、`width`、`height`，使用 `opendesk-native`。窗口需要 `type: 'window'` 及当前窗口的 `windowId`、`windowOwnerPid`。全屏和窗口默认使用 `openscreen`。脚本仍显示本地确认和前台指示。脚本与 App Mode 各自持有会话，业务逻辑和本机排他租约共用。

- `native-core.js` 管理开始、状态、停止、收据校验与失败隔离。用户 Movies 目录中的 `.capture.lock` 协调使用该控制器的本机实例。
- 应用内 Swift Bridge 持有 Helper 的 stdin，经明确的 `stop`、对应的停止事件、正常退出和 AVFoundation 媒体验证后，使用同卷原子移动发布 MP4。构建方式、MIT 许可证及保存失败恢复见 [Bridge README](openscreen-bridge/README.md)。
- App Automation 可用时，`screenRecorder.status` 和 `screenRecorder.result` 通过现有权限公开为只读。当前权限合同未开放远程开始或停止录屏。

## 验证

从仓库根目录运行。纽约时区用于覆盖夏令时跳时和重复时刻。Bridge 协议测试使用本次隔离构建，生成的测试视频保存在 `.runtime/tests/screen-recorder/` 的临时目录。

```bash
node --test tests/screen-recorder/*.test.mjs
TZ=America/New_York node --test tests/screen-recorder/recording-schedule.test.mjs
python3 tests/screen-recorder/openscreen-smoke.test.py
mkdir -p .runtime/tests/screen-recorder
bridge_test_dir=$(mktemp -d .runtime/tests/screen-recorder/bridge-build.XXXXXX)
apps/screen-recorder/openscreen-bridge/build.sh --build-only --output-dir "$bridge_test_dir" --helper-source .runtime/screen-recorder/openscreen && OPENDESK_SCREEN_RECORDER_BRIDGE_BUILD_DIR="$bridge_test_dir" python3 tests/screen-recorder/openscreen-bridge.test.py
```

界面设计、评分和关键测试条件见 [UI-QUALITY.md](UI-QUALITY.md)。引擎和成片的历史验证见 [NEXT.md](NEXT.md)。
