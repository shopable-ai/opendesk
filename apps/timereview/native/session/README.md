# TimeReview Go 会话接线

`serve` 为 `--profile` 指定的绝对目录持有唯一实例锁。它把同一目录作为 `session.Options.StateDir` 创建 `Manager`，初始化核心后调用 `Start()`。`ctl` 把托盘动作投递给该实例。

| 用户操作 | 旧源码 | serve 调用 | 隔离验证 |
| --- | --- | --- | --- |
| 首次启动与重启 | `main.go:onReady`、`startup_login_restore.go` | `Start()` | 已存有效会话可离线恢复；凭据暂不可读时静默重试；有效事务重绑原监听端口；首次启动打开单个登录页 |
| 时间报表、账户与充值、待办 | `main.go:onReady` 的点击处理器、`webpage_url.go` | `Action("dash" / "growth" / "money")` | 核对原 URL、非受控参数、hash 路由和语言 |
| 语言 | `main.go:onReady`、`tray_presenter.go` | `Action("languageSystem" / "languageChinese" / "languageEnglish" / "languageReload")` | 手动偏好持久化；系统模式按平台 UI 语言列表解析 |
| 登录与退出登录 | `main.go:handleLogin / acceptLoginCallback / handleLogout` | `Action("login")`、`Action("logout")` | 认证端决定账号，一次性 state 和存储读回验证完成后发布；登出停止核心并清理凭据 |
| 失效与退出应用 | `main.go:invalidateLoginToken / onExit` | `Invalidate(generation)`、`Close()` | 迟到的 401 不清除新一代会话；退出取消未完成事务并保留已保存会话 |

## Profile 与网页

在 `<profile>/profile.json` 提供完整的四个地址。下面的配置要求测试接收端监听本机 18088 端口。

```json
{
  "ActionBase": "http://127.0.0.1:18088",
  "ActionBase_LOGIN": "http://127.0.0.1:18088/#/login",
  "ActionBaseWWW": "http://127.0.0.1:18088/",
  "ActionDashboard": "http://127.0.0.1:18088/#/todo/time-review"
}
```

产品缺省值沿用旧包内配置的 HTTPS 地址。存在但缺字段的 profile 启动时报错。`Backend() string` 可在 `Open` 后读取这个独立于登录响应的 API base，用于核心的后端归属检查。账户与充值追加 `common/pay`，待办追加 `todo/task`。`uiLocale` 取 `en` 或 `zh-CN`，`uiLocaleSource` 取 `native`。Vue hash 路由的参数放在 `#` 内。

`<profile>/session/` 下的私有状态记录设备标识、语言偏好、凭据存在标记和有效期 10 分钟的待处理事务。系统凭据 key 基于 profile 实际路径和 API base。macOS 使用独立服务 `com.opendesk.timereview.session` 的 Keychain 项，Windows 使用当前用户 DPAPI，Linux 使用 Secret Service。每项一次保存认证端返回的账号、索引、用户名、后端和原 token。后台恢复不访问旧 TimeReview 配置目录。旧数据导入由迁移任务负责。

## 回调与事件

登录页收到 `from=exe`、`ukeyPC`、`callback` 和语言参数。`callback` 指向 `http://127.0.0.1:<动态端口>/login?state=<一次性随机值>`。页面用 GET 追加单个 `token`。跨来源请求仅接受配置登录页的 Origin。客户端带原始 `Authorization` 请求 `<ActionBase>/app/todo/action/config?type=exe`，拒绝重定向。响应需为 HTTP 200 和完整 JSON，例如 `{"code":1000,"data":{"userId":42,"index":7,"username":"A"}}`。成功码为 0 或 1000。已消费或过期的 state 返回 HTTP 401；认证服务、凭据存储或核心接线出错返回 HTTP 500。重新点击登录可生成新事务。

`Options.OnSession func(*session.Credential) error` 同步串行交付 `Backend string`、`Account int64`、`Index int`、`Token string`、`Generation uint64`。每次恢复或登录均分配新 generation。核心发请求时记录当时的 generation，处理该请求的 401 时传给 `Invalidate`。断开一项已发布会话时，回调参数为 `nil`。回调期间只操作核心，退出时先关闭会话再关闭核心。凭据只在 Go 进程内传递。

`Status() session.Status` 面向托盘返回 `authenticated`、`restoring`、`pending`、`username`、`languageMode`、`locale`、`messageKey`、`generation`。`Changes() <-chan struct{}` 合并多次刷新信号，接收后重新读取当前状态，通过调用方 context 结束订阅。`Open` 只加载配置，`Start() error` 启动监听与恢复，`Action(id string) error` 处理托盘动作，`Close() error` 可重复调用。

## 隔离复跑

从 OpenDesk 仓库根目录运行。

```sh
go test -mod=readonly -race -tags timereview_fixture -count=1 ./apps/timereview/native/session
```

`Options.OpenURL func(context.Context,string) error` 可在无桌面测试中捕获完整目的地址，真实 App Mode 留空使用系统浏览器。仅 `timereview_fixture` 构建提供 `NewFixtureStore(profileDir) (Store,error)`。它要求完整回环端点与目录匹配，在临时 `<profile>/session/fixture-credentials/` 写入合成账号记录，支持跨进程重启。集成验收通过本机登录页和认证接口提交测试账号，`ctl` 无需读取凭据或回调 state。
