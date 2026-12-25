# TimeReview 0.6.1

## Windows 本地时间报表

报表逐行显示活动秒数，包括单次采样的 0 秒。所有记录都有有效时长时，摘要同时显示合计秒数。导入的记录缺少有效时长时，摘要只显示日期与条数。

打开 TimeReview 时采集处于关闭状态。点击「开始记录」后，窗口和托盘会显示记录状态。将要计时的应用切到前台。约每两秒采样一次，已空闲 30 秒、活动窗口不可用或位于 TimeReview 的 UI 宿主时跳过。关闭报表窗口后本次记录会继续，仍可从托盘停止。重新启动应用需再次点击开始。

点击「停止并保存」后，窗口显示文件路径，并从文件重新读取本次报表。也可以在托盘点击「停止并保存」，再打开「本地时间报表」。无有效记录时不创建文件。正常退出、日期变化、指定窗口失效、采样程序失败或达到 3,000 段时停止，尝试保存已有记录。写入失败会保留本次记录，可重试或明确放弃。强制结束进程或断电会丢失未保存记录。

每次记录单独新建一份本地单日 JSON，目录为应用数据目录下的 `timereview/reports/`。沿用 `OPENDESK_APP_DATA_DIR` 或用户主目录下的 `.opendesk/apps/com.opendesk.timereview.dev`。选择仅当前用户可访问、支持硬链接的本地目录，避免共享盘和同步目录。文件使用目录继承的权限，内容为明文。可在资源管理器中删除不再需要的文件。「清空视图」只清空窗口。要重读报表，在路径框粘贴文件地址，点击「读取报表」。原有单日文件也可打开，读取上限为 4 MiB。

### 数据范围

- `code: 0`、`data.list`。每行只含本地开始时间 `createTime`、可执行文件名 `name` 和观测跨度 `durationSeconds`。后者只累加连续同名观测之间的时间，仅一次观测时为零。切换应用、空闲、丢失前台或采样间隔超过 6 秒都会分段。采样间的短暂切换可能漏记。
- 采样程序只在请求时执行一次。用系统上次输入时间判断空闲，仅申请进程有限查询权限，从映像路径提取文件名。没有键鼠钩子、截图、标题、正文、剪贴板、命令行或图标读取。PID、HWND 和完整路径均不进入报表。Windows 本地记录不启动账户服务、不读取账号队列、不上传。macOS 保留[原有服务与托盘](native/bridge/README.md)。

## 限定合成窗口验证

仅在已获授权的独立测试环境使用真实 Windows 宿主。用隔离的本地应用数据目录和合成测试窗口，由夹具直接提供自己的进程 ID 与顶层窗口句柄。禁止通过枚举个人窗口寻找目标。

1. 勾选「仅限指定窗口」(`onlyWindow`)，在 `windowTarget` 输入夹具提供的十进制 `PID:HWND`，如 `987:1234`。确认勾选仍然有效，再点击 `startTracking`。限定模式每次都使用 `--window PID:HWND`。格式错误、窗口已销毁或所属进程变化均不会转入普通模式。
2. 将该合成窗口切到前台至少 6 秒，在该窗口中交互。切到另一个合成窗口至少 4 秒，再切回。期望只有目标程序出现，切走期间不查询其他程序身份，切回另起一段。注意窗口标识只在本次窗口生命周期内有效。
3. 点击 `stopTracking`。核对 `reportPath`、`summary`、`rows` 和磁盘 JSON。清空后用原路径重读，核对记录一致。仅导入文件无法验证采集。测试过程中不得取消限定范围。

## 构建和隔离回归

从 OpenDesk 仓库根目录运行，使用仓库 Go 工具链和本机模块缓存。回归只使用内存 App Shell、虚拟时钟、合成观察与隔离目录。测试构建 `timereview_fixture` 从标准输入读取观测，不含 Win32 实现。

```sh
node --test tests/timereview-tray/windows-contract.cjs tests/timereview-tray/windows-sample.test.cjs
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go vet -mod=readonly ./apps/timereview/native/windows-sample
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -mod=readonly -trimpath -buildvcs=false -ldflags='-s -w' -o .runtime/build/timereview/windows/bin/windows/timereview-sample.exe ./apps/timereview/native/windows-sample
```

集成方将生产构建放在 TimeReview 暂存包的 `bin/windows/timereview-sample.exe`。同步 `main.js`、`tray.js`、`opendesk.app.json` 和整个 `assets/`。特别检查 `assets/windows-activity.js` 和采样 EXE 的哈希，打包时不能按旧规则跳过整个 `bin/`。不要打入测试构建。要求 Windows Runtime 支持托盘子菜单、退出守卫、`Command.run` 的 `hideWindow` 和 `File.writeNew`。宿主静态校验不执行 JS 或采样程序，仍需从实际入口验证。
