# OpenDesk Windows 录屏桥接程序

Windows 11 x64，C++17，使用 Windows Graphics Capture、D3D11、GDI、DWM、WIC、Media Foundation 和 Shell。生成 H.264 视频轨道，默认无声。可选 WASAPI 音源和 Media Foundation 摄像头。系统须提供 Media Foundation 和 H.264 编解码器。静态链接 GCC 运行库，无需 FFmpeg 或第三方录制组件。

## 构建便携目录

在 Windows 11 x64 使用 PowerShell 7、Windows x64 版 OpenDesk App Builder 2.25.0 和包含 Windows.Graphics.Capture 及其互操作头文件的 MinGW-w64。以下命令从仓库根目录执行。输出目录必须尚不存在。

~~~powershell
.\apps\screen-recorder\windows-bridge\package.ps1 -OpenDesk 'C:/OpenDeskBuilder/opendesk.exe' -Compiler 'C:/w64devkit/bin/g++.exe' -OutputPath 'D:/Review/Recorder' -Review
~~~

脚本在临时目录按发布清单复制运行文件，以 Windows 桥接程序替换 macOS 二进制，验证并构建后检查输出包。Windows 清单要求 Runtime 2.25.0。评审开关 `-Review` 追加 `.review` 应用 ID 并更换托盘提示，避免唤回原包。省略该开关保留原 ID。录制配置与输出目录仍按当前 Windows 用户共用。打包后双击输出目录中的 `opendesk-desktop.exe`。分发时保留整个目录。App Builder 不提供发行商签名或安装器。

## 视频详情

视频列表只扫描当前保存目录。点击某条视频的「详情」时，Windows 才会执行 recorder.exe duration <本地 MP4 或 MOV 文件>。程序以只读方式打开文件并返回 Media Foundation 报告的 durationMs，单位为毫秒。文件无法解析时显示「无法读取」。读取元数据不需要桌面坐标，也不会打开播放器。录制和截图仍需要物理坐标校验。切换目录或文件变更后须重新选择。

## 单独构建桥接程序

在仓库根目录的 PowerShell 执行以下命令。默认生成 `.runtime/screen-recorder/windows-bridge/recorder.exe`（相对于仓库根目录），不会安装到应用。可用 `-OutputPath` 指定独立构建路径。

~~~powershell
.\apps\screen-recorder\windows-bridge\build.ps1 -Compiler 'C:/w64devkit/bin/g++.exe'
~~~

在独立目录中同时放置 recorder.cpp、window_capture.h、camera_capture.h 与 audio_capture.h 后，也可直接编译。

~~~powershell
& 'C:/w64devkit/bin/g++.exe' -std=c++17 -municode -O2 -static -o recorder.exe recorder.cpp -lmfreadwrite -lmfplat -lmfuuid -lole32 -luuid -lshell32 -ldwmapi -lgdi32 -luser32 -ld3d11 -lruntimeobject -lwindowscodecs -lshlwapi -lmf -lbcrypt
~~~

由打包方复制到录屏小应用副本的 `bin/windows/recorder.exe`。宿主应隐藏子进程控制台并捕获 stdout，每次以参数数组调用一个命令。stdout 只有一行 UTF-8 JSON。成功退出码为 0，失败或取消为非零，格式为 `{"error":"ERROR_CODE"}`，部分保存失败另有 `recovery`。

## 来源与坐标

所有位置和尺寸均为 Windows 虚拟桌面的物理像素，左侧和上方显示器可以有负坐标。进程要求 Per-Monitor V2 DPI 感知。

| 命令 | 结果与操作 |
| --- | --- |
| `probe` | 检查媒体组件、显示器和音源能力。cameraPiP 表示组件支持画中画，设备权限在开录时检查。 |
| microphones / cameras | 分别列出带 id 和 label 的设备，不打开采集流。 |
| `windows` | 可见、未最小化、有标题的合格顶层窗口组成的数组。元素格式见下方。 |
| `pick` | 高亮指针下的窗口，单击返回一个窗口对象。按下与松开须在同一窗口。 |
| `region` | 拖动框选并松开确认，返回 `{x,y,width,height}`。选区至少 24 × 24，须在单台显示器内。 |
| `region X Y WIDTH HEIGHT` | 预置矩形，回车或框内单击接受。可拖动整块、边或角，松开确认。 |
| `open PATH` | 通过文件激活请求 Windows 11 媒体播放器打开已有的 MP4 或 MOV，激活失败时交给系统文件关联。返回的 playerPid 仅表示激活成功。 |
| `reveal PATH` | 使用资源管理器选中该视频。两个 Shell 命令的 `{"ok":true}` 仅确认请求已交给系统。 |

~~~json
{"ok":true,"screenshot":true,"cameraPiP":true,"audioModes":["none","system"],"monitors":[{"id":"\\\\.\\DISPLAY1","x":0,"y":0,"width":1920,"height":1080}]}
~~~

~~~json
{"windowId":132456,"windowOwnerPid":1234,"title":"示例","bounds":{"x":100,"y":100,"width":960,"height":540}}
~~~

点选、框选按 Esc 或右键返回 `{"error":"CANCELED"}`。调用方负责恢复焦点、保留上次来源。窗口 ID 与 PID 均为十进制正整数。显示器 ID 来自 `MONITORINFOEXW.szDevice`。整屏录制前，宿主应重新探测，将 `Screen.getDisplays()` 的 ID 和像素尺寸与探测结果核对。匹配失败时拒绝开始。逻辑选区转换时按显示器各自原点缩放左右、上下边界，原生框选应保留最初的物理矩形。

## PNG 截图

探测返回 `screenshot: true` 后，可调用 `screenshot OUTPUT window HWND PID` 或 `screenshot OUTPUT rect X Y WIDTH HEIGHT`。目标应为新的本地 .png 文件。窗口截图用 PrintWindow，只捕获指定窗口。WIC 输出到临时文件，发布时禁止覆盖同名文件。宿主校验输出路径、大小、PNG 头尾及尺寸。

## 录制与文件协议

~~~text
record OUTPUT FPS MAXHEIGHT SHOWCURSOR window HWND PID
record OUTPUT FPS MAXHEIGHT SHOWCURSOR rect X Y WIDTH HEIGHT
~~~

- `OUTPUT` 使用已存在目录中的全新本地盘符绝对路径，扩展名为 .mp4。支持正、反斜杠。入参中有空格时仍作为一个参数传递。成功回执原样返回路径。
- 应用传入帧率 24、30 或 60，最大高度 720、1080 或 2160，指针开关 0 或 1。首帧按比例限制在指定高度和 4096 像素宽以内，宽高取偶数。编码尺寸保持固定，窗口尺寸变化会缩放到该画幅。
- `window` 优先使用绑定指定 HWND 的 Windows Graphics Capture 双帧池，读取最新可用帧。初始化失败、首帧超时（750 毫秒）、尺寸变化或读取失败时改用同一窗口的 PrintWindow，请求前后检查 HWND、PID 和窗口状态。遮挡不切换为桌面截图。窗口关闭、隐藏或身份消失后自动收尾，暂停时同样检查。最小化报 `WINDOW_MINIMIZED`。目标应用不响应或不绘制可能导致阻塞或缺失内容，宿主应保留启动和停止超时。系统或受保护窗口可能只绘制黑色，首帧解码无法证明应用内容可见。
- `rect` 只用 BitBlt 采集给定物理矩形，逐帧复查所属显示器边界。整屏传匹配的显示器矩形。其他窗口或浮栏进入矩形也会入镜。

以上两种 record 命令均可追加以下参数组，每组最多一次。省略时不打开对应设备。

- audio MODE ID GAIN 可选 system、microphone 或 mixed。ID 为所选麦克风标识或 default，GAIN 为 0–2。系统回环来自默认输出端点，包含其他应用的声音。成片校验 48 kHz 双声道 AAC 音轨和时长。
- camera ID SHAPE POSITION WIDTH 使用 cameras 返回的标识。形状为 rectangle 或 circle，位置为 top-left、top-right、bottom-left 或 bottom-right，宽度为 15–45 的整数百分比。摄像头在暂停时释放，恢复时重新取得画面。失败时返回 CAMERA 类错误。

成功回执中的 timing 分列采集、NV12 转换、WriteSample 提交和 Finalize 收尾耗时，并区分 graphicsFrames 和 printFrames。Media Foundation 异步编码与落盘可能重叠，提交时间包含背压，无法直接算出纯编码与磁盘时间。

调用方为每次会话分配新路径，并在进程退出后清理自身请求文件。标志文件均在完整 OUTPUT 后追加后缀，可为空。

1. 桥接程序独占 `OUTPUT.lock`。首帧成功送入 Sink Writer 后创建 `OUTPUT.ready`，宿主此时开始计时。
2. 宿主新建 `OUTPUT.pause`，等待 `OUTPUT.paused` 出现。删除请求后等待回执消失。使用单调时钟的实际帧时间戳，扣除暂停区间。慢帧会跳过错过的采样时刻。
3. 宿主创建 `OUTPUT.stop` 后等待进程退出，暂停中也可停止。程序清理所持回执和锁。启动前已存在停止请求时取消。
4. 程序在目标同目录独占新建随机命名的 MP4，Finalize 后重新打开，核对 H.264、尺寸、正时长和文件大小，解码首帧，再通过不允许替换和跨卷复制的 MoveFileExW 发布。时长取自成片，fps 为请求帧率。宿主收到成功结果后仍应核对路径和大小。

~~~json
{"durationMs":5010,"sizeBytes":938210,"pixelWidth":960,"pixelHeight":540,"fps":30,"codec":"H.264","finalized":true,"output":"D:/Recordings/example.mp4","stopReason":"manual"}
~~~

窗口自动收尾时 `stopReason` 为 `window-closed`。目标已存在时返回 `OUTPUT_EXISTS`。录制中出现错误但前段可封装并验证，或最终发布失败时保留经过验证的临时文件并返回恢复路径。未写入首帧或验证失败的临时文件会尝试删除。强制终止进程不保证得到可恢复视频。

~~~json
{"error":"OUTPUT_PUBLISH_FAILED","recovery":{"path":"D:\\Recordings\\.opendesk-{GUID}.mp4","sizeBytes":938210}}
~~~

## 真机核对建议

使用无个人内容的合成窗口，上下放不同颜色，显示动态计数。分别核对窗口被遮挡、暂停期间画面排除、正常停止、暂停时关窗、错误 PID、最小化、Esc 取消和重新开始。验证恢复时，在 ready 后用测试文件占用目标路径，检查测试文件未变且 recovery 可打开。单屏与区域只在整个目标范围都可安全采集时验证。独立播放核对方向、范围、时长、动态画面和无声。
