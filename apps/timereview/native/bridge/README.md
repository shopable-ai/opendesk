# TimeReview helper 接线

从 OpenDesk 仓库根目录构建。普通构建产物默认写到 `.runtime/build/timereview/production/bin/timereview-helper`，隔离构建写到相邻的 `fixture/bin/`。可传绝对输出路径将二进制放入对应 staging 包的 `bin/`。

```sh
./scripts/build_timereview_helper.sh
./scripts/build_timereview_helper.sh --fixture
```

## App Mode

`helper` 是该包 `bin/timereview-helper` 对应的可执行文件。JS 用一次 `Command.run` 持有运行中的服务，退出时发送 `quit` 并等待服务退出。execution teardown 可取消整个命令进程组。服务还监视直接父进程并持有 profile 锁及 SQLite 写者锁。

```js
const controller = new AbortController();
const owner = Command.run(helper, [
  'serve', '--profile', profile, '--runtime', System.getExecutablePath(), '--package', Execution.scriptDir,
], {emitOutput: false, signal: controller.signal});

async function control(action) {
  const result = await Command.run(helper, ['ctl', '--profile', profile, action],
    {emitOutput: false, timeout: 10000});
  return JSON.parse(result.stdout);
}
```

`profile` 是当前用户独占的绝对目录（0700）。启动时可轮询只读的 `state` 直到服务就绪，并同时处理 `owner` 的退出或异常。UI 动作只发送一次。

| 操作 | 旧版依据 | helper 命令 | 进程层验收 |
| --- | --- | --- | --- |
| 启动、登录、退出登录 | `main.go:onReady/handleLogin/handleLogout` | `serve` 触发恢复或首登，`ctl login/logout` | 登录回调绑定账号；注销后采样与发送终止 |
| 查看报表、账户、任务、语言 | `main.go:onReady` 点击处理器、`tray_presenter.go` | `dash/growth/money/languageSystem/languageChinese/languageEnglish/languageReload` | 由 session 处理浏览器与语言；页面目的地址可用测试 opener 观测 |
| 暂停、恢复 | `main.go:togglePause`、`internal/activity/monitor.go:checkAndReport` | `pause/resume` | 当前进程停止新增，已持久记录仍可重传 |
| 登录启动、系统设置 | `main.go:toggleAutostartPreference/openAutostartSettings` | `autostart/autostartSettings` | 观察 `startAtLogin` |
| 退出应用 | `main.go:onExit` | `quit` | 等待 serve 退出，再启动同一 profile，读回保留的账号和积压 |

`state` 和 `startup` 均只读。各动作返回 JSON 快照。系统设置打开失败时，只有当次 `autostartSettings` 回执包含 `startAtLoginSettingsFailed: true`。下例为刚派发登录时的一种状态。

```json
{"connected":false,"paused":false,"pending":0,"authenticated":false,"restoring":false,"loginPending":true,"username":"","languageMode":"system","locale":"zh-CN","messageKey":"login.waiting","generation":0,"startAtLogin":{"state":"disabled","checked":false,"desired":false}}
```

`pending` 是当前后端与账号的 SQLite 积压条数，`loginPending` 是网页登录事务。核心遇到耐久队列错误时设置 `fault`。子命令失败返回非零，JS 从 `CommandError` 处理；状态不包含 token。清理完成以 `serve` 的退出为准。

## 确定性采样与复跑

`timereview_fixture` 构建用文件替换整个 macOS 采样源、使用独立凭据存储并将登录启动限制在隔离 profile。该 profile 中的 `profile.json` 需要完整提供 `ActionBase`、`ActionBase_LOGIN`、`ActionBaseWWW`、`ActionDashboard` 四个回环 URL。加入仅测试构建支持的 `serve --capture-urls` 时，浏览器调用会写入私有 `fixture-urls.ndjson`，每行包含 `url`。隔离 App Mode 实点网页使用默认系统浏览器。

测试驱动向 `profile/fixture-ticks/` 写临时文件，再按递增的零填充序号改名为 `*.json`。每个文件提供一个观测时刻及该时刻的前台应用。例子：

```json
{"at":"2026-12-03T23:58:00.125+08:00","appId":"fixture.editor","name":"Editor","path":"/fixture/Editor.app","pid":11,"idleMs":0,"trusted":true}
```

第一个已登录观测建立计时起点。持续喂入间隔一秒的观测，到第 61 个观测时自动达到第一次分钟报告机会。可选 `reportIdleMs` 表示报告时独立复读的空闲时长。调度器按文件名排序处理，每个已消费的 `.json` 改名为 `.done`。它确认时钟已推进；是否落盘与上传分别从 `timereview-queue.sqlite` 和接收端核对。暂停时仍推进虚拟时钟，注销后停止消费。每次耐久新增和重连会唤醒异步发送；定期重试使用真实的 30 秒间隔。

以下两项进程测试覆盖重复启动、父进程消失、长 profile 路径、自动成片、503、退出、保存原表单跨进程补传、ACK 及独立 SQLite 读回。

```sh
go test -mod=readonly -race -count=1 -tags timereview_fixture -timeout 90s -v ./apps/timereview/native/bridge
```
