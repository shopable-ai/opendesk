# Voice Input Receiver 验收

所有命令从 OpenDesk 仓库根运行。手机配对界面改版按 [配对码直显目标与关键 UI 验收](../../apps/voice-input-receiver/PAIRING-UI-ACCEPTANCE.zh-CN.md) 执行。下文是本机接收与投递测试入口。

接收器 0.8.0 的「测试与缓存」提供「复制本机配置」、本机暂停、撤销与面板自测。「绑定接收文稿」提供 TextEdit 选择和确认。

## Windows 11 手机接收与离线验证（接收器 0.14.0）

统一 Runtime 使用 OpenDesk 2.24.0。保留包 ID `com.opendesk.voice-input-receiver`、主窗口 ID、单实例与托盘配置。用 Windows 标准 CGO 构建流程编译 `./cmd/opendesk`，并将完整应用目录与配套 UI Host 一同打包。无需 Go overlay、测试标签或独立接收器进程。集成时同时更新 Runtime 和小应用，仅替换脚本无法启用原生接口。

Windows 下首次打开文稿窗口，不自动开启局域网监听。配对地址需手动添加，操作见[接收器使用说明](../../apps/voice-input-receiver/README.md)。Windows 安全存储与独占锁按当前系统用户隔离，复制便携目录或切换 App Mode 数据目录不会产生独立的手机身份。请勿把本机安全存储、回执数据库或锁文件打入发布包。

依赖已在本地缓存时，可从仓库根目录离线执行以下命令。仅测试工具使用 `voice_fixture` 标签。

~~~sh
export GOPROXY=off GOTOOLCHAIN=local GOFLAGS=-mod=readonly
node --test tests/voice-input-receiver/*.test.js
node tests/voice-input-receiver/tools/phone-fixture/verify.js
GOFLAGS='-mod=readonly -race' node tests/voice-input-receiver/tools/phone-fixture/verify.js
go test -race -count=1 ./internal/voiceinputingress/...
go test -count=1 ./pkg/runtimeversion
go vet ./internal/voiceinputingress/...
go vet -tags voice_fixture ./internal/voiceinputingress ./tests/voice-input-receiver/tools/phone-fixture
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go vet ./internal/voiceinputingress/...
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build ./internal/voiceinputingress
~~~

完整 Windows Runtime 编译另需 Windows CGO 工具链。暂存和检查时使用独立空输出目录，下面的命令以 macOS 交叉编译环境为例，要求已配置指向 Windows x64 的 `CC`、`CXX`，另有与源码匹配的本机 `OPENDESK` 供静态校验。

~~~sh
mkdir -p .runtime/build/voice-input-receiver
out=$(mktemp -d "$PWD/.runtime/build/voice-input-receiver/standard-XXXXXXXX")
GOOS=windows GOARCH=amd64 CGO_ENABLED=1 go build -trimpath -o "$out/opendesk.exe" ./cmd/opendesk
go run ./scripts/tools/app-mode-payload -target windows -source "$PWD/apps/voice-input-receiver" -destination "$out/app-mode"
"$OPENDESK" app validate "$out/app-mode"
"$OPENDESK" app doctor "$out/app-mode"
~~~

| 验证范围 | 可确认的结果 |
| --- | --- |
| Windows 面板合成夹具 | 加载真实入口和模板，模拟控件、私网列表及 App Shell。覆盖选网、掉线、手动启停、扫描、撤销、隐藏再打开、结果未知、满容量与本机自测分离。 |
| 回环协议夹具 | 仅连接 `127.0.0.1` 随机端口。合成手机使用 TLS 1.3、六位码 CPace 和现有授权。验证重建接收器后身份及授权保留，未授权、错误授权期、错误绑定、暂停、正文摘要不符、旧序号和撤销后请求均被拒绝。 |
| 文稿投递 | 真实 Go 处理器和应用入口通过管道串联。写前复核许可，模拟只读控件写后比对全文，核对 UTF-8 区间、APPLIED / PROVED、原回执查询、重复投递只写一次及重建后的撤销状态。 |
| 尚需现场验证 | Windows 网卡绑定、系统防火墙、DPAPI、跨进程独占与磁盘回执、真实 WebView2 控件、手机手动连接和实际投递。夹具使用内存安全存储替身与内存 SQLite，不能证明这些系统行为。 |

## 浏览器手测（Mac 接收，同机或局域网发送）

1. 启动接收器。若权限检查显示缺少辅助功能权限，先在「系统设置 → 隐私与安全性 → 辅助功能」授权同一 OpenDesk 入口。

   ~~~sh
   ./dist/opendesk permissions status --json --feature ui-automation
   ./dist/opendesk -app ./apps/voice-input-receiver -console-mode script
   ~~~

2. 接收器显示「本机已连接 · 接收中」后，点「复制本机配置」。在第二个终端保存私有配置。用 TextEdit 打开两份合成纯文本文稿，一份用于投递，一份用于比对。在接收器点「选择 TextEdit 文稿」，核对窗口编号并确认绑定投递文稿。

   ~~~sh
   cfg=.runtime/tests/voice-input-receiver/web-session.private.json
   mkdir -p .runtime/tests/voice-input-receiver
   (umask 077; touch "$cfg" && chmod 600 "$cfg" && pbpaste > "$cfg")
   ~~~

3. 用 Node.js 22 或更新版本启动网页服务。默认只在 Mac 本机提供 [http://127.0.0.1:8765/](http://127.0.0.1:8765/)。

   ~~~sh
   node tests/voice-input-receiver/tools/manual-page/server.js --config .runtime/tests/voice-input-receiver/web-session.private.json
   ~~~

   在可信局域网中使用时，改用下面的命令。若上一条正在运行，先在它的终端按 **Ctrl+C**。将 IPv4 改为接收器 Mac 当前网络接口的地址。Wi-Fi 常见接口为 `en0`，可用 `ipconfig getifaddr en0` 查看，接线或使用其他接口时可在系统网络设置中查看。启动后使用终端打印的局域网地址。这台验收 Mac 的地址是 [http://192.168.28.244:8765/](http://192.168.28.244:8765/)。

   ~~~sh
   node tests/voice-input-receiver/tools/manual-page/server.js --config .runtime/tests/voice-input-receiver/web-session.private.json --lan 192.168.28.244
   ~~~

4. 在发送端打开地址，用启动终端显示的**本轮网页访问码**解锁。看到「连接正常 · 接收中」后填好下方合成文字。在接收 Mac 的 TextEdit 两行之间放好插入光标，再从另一台设备点击「发送」。换绑后在 Mac 核对新目标，再刷新发送页的连接状态。看到「已插入」后，逐字核对插入点、换行、原有前后文和旁侧文稿。用同一台 Mac 测试时，使用下方直发命令并让 TextEdit 保持前台。点击同机网页会让浏览器获得焦点。

   ~~~text
   # 语音手测 Voice 🧪
   - 中文 English
   > **Markdown 原文** ✅
   ~~~

5. 按 **Ctrl+C** 停止网页，删除私有配置，在接收器中点「撤销本机连接」或「退出」。同一轮请只运行一个网页服务。接收器重启或撤销连接后，请重新复制配置。服务、访问码和最近投递状态只在本轮有效。

   ~~~sh
   rm .runtime/tests/voice-input-receiver/web-session.private.json
   ~~~

网页通过明文 HTTP 发送合成文字和网页访问码，请在可信局域网使用。网页访问码与接收器凭据分开。浏览器只连接网页服务，接收器的私有配置保留在 Mac。接收器连接端口仍为 IPv4 loopback。默认端口冲突时可给启动命令加 `--port 8766`，并使用服务打印的地址。

将手测工具复制到另一台接收器 Mac 时，把 [manual-page](tools/manual-page/) 中的 `index.html`、`page.js`、`server.js` 一起复制，在那台 Mac 上用其接收器生成的配置启动。发送端设备只需浏览器。

### 手测清单

| 场景 | 页面与 TextEdit 的预期 |
| --- | --- |
| 目标编辑区取得焦点后发送合成文字 | 「已插入」，HTTP 202；逐字核对插入点和旁侧文稿 |
| 紧接着发送两段不同文字 | 序号递增，两段按顺序各插入一次 |
| 点「查询回执」，再点「重试同一投递」 | 收到原回执；重试显示 HTTP 200，投递 ID、序号和回执 ID 一致，全文无变化 |
| 接收器点「暂停接收」后发送 | 「已拒绝」及 `PAUSED`，目标全文无变化。点「恢复接收」后刷新网页连接状态 |
| 当前焦点无法接收编辑输入时发送一段 | 「只缓存」，HTTP 202；目标全文无变化，接收器缓存数加一 |
| 网页显示「结果未知」 | 先点「查询回执」并回读 TextEdit。查到明确回执后继续。始终无法确认时，先核对原文稿，再撤销旧连接、重新准备会话并在新标签页打开 |

接收器处于暂停时，健康响应显示尚未就绪。为测试拒绝，网页对已认证连接仍保留发送入口。各浏览器共享最新投递。浏览器在等待发送结果时断开，恢复后可用同一投递 ID 查询最近 128 项中的原回执。「重试同一投递」只对最新且已有明确写入或缓存回执的一项开放。

### curl 直发诊断

从仓库根执行。先确认绑定目标，再停止网页服务并复制一份最新连接配置，避免两个发送者同时使用同一序号。下面用配置中当时的绑定向本机 Webhook 投递一段合成文字。终端只打印状态和回执标识。若没有返回可核对的回执，先核对 TextEdit，避免重复执行这段命令。

~~~sh
bash <<'BASH'
set -euo pipefail
cfg=.runtime/tests/voice-input-receiver/web-session.private.json
wire() {
  node -e '
    const {readFileSync} = require("node:fs");
    const {createHash, randomUUID} = require("node:crypto");
    const [file, part] = process.argv.slice(1);
    const c = JSON.parse(readFileSync(file, "utf8"));
    if (part === "curl") {
      console.log("url = " + JSON.stringify(c.url));
      for (const [key, value] of Object.entries(c.headers)) {
        console.log("header = " + JSON.stringify(key + ": " + value));
      }
    } else {
      const payload = "curl 手测 Hello 🧪\n";
      const body = {version: 1, deliveryId: randomUUID(), segmentId: randomUUID(), ...c.peer,
        ...(c.bindingId ? {bindingId: c.bindingId} : {}),
        sequence: c.nextSequence, kind: "segment", formatVersion: 1, payload,
        payloadHash: createHash("sha256").update(payload).digest("hex")};
      console.log(JSON.stringify({method: "POST", path: "/v1/voice-input/segments",
        senderId: c.peer.senderId, pairingEpoch: c.peer.pairingEpoch, body}));
    }' "$cfg" "$1"
}
wire body | curl -q --silent --noproxy '*' --max-time 12 --config <(wire curl) --data-binary @- \
  | node -e 'try {
    const {state, applyStatus, receiptId, error} = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    console.log(JSON.stringify({state, applyStatus, receiptId, code: error?.code}));
  } catch { console.error("结果未知，请核对 TextEdit。"); process.exitCode = 1; }'
BASH
~~~

## 独立回归用例

Node 用例覆盖协议、进程内状态、语音缓存和网页服务。Go 用例验证原生模块和版本对齐。

~~~sh
node --test tests/voice-input-receiver/*.test.js
go test -race ./internal/voiceinputingress ./pkg/runtimeversion
./dist/opendesk -script tests/runtime-api/accessibility.js -console-mode script
~~~

准备两份独立 TextEdit 测试文稿，记录目标初始文字、插入光标和旁边文稿在编辑器中的初始文字。正文使用合成测试数据。检查同一入口的辅助功能权限，然后运行正式接收器：

~~~sh
./dist/opendesk permissions status --json --feature ui-automation
./dist/opendesk -app ./apps/voice-input-receiver -console-mode script
~~~

等待自动连接后点击「复制本机配置」，再确认绑定本轮使用的 TextEdit 测试文稿。在仓库根保存为私有文件，勿打印或提交：

~~~sh
mkdir -p .runtime/tests/voice-input-receiver
(umask 077; pbpaste > .runtime/tests/voice-input-receiver/session.private.json)
chmod 600 .runtime/tests/voice-input-receiver/session.private.json
~~~

先让焦点离开任何编辑区，运行 `held`，确认只进入缓存。再切到目标文稿并把光标放在两行之间，从后台终端运行 `basic`。以下命令假定这是一个新会话。报告文件要求此前不存在。

~~~sh
python3 tests/voice-input-receiver/tools/simulator/simulator.py held --config .runtime/tests/voice-input-receiver/session.private.json
python3 tests/voice-input-receiver/tools/simulator/simulator.py basic --sequence 2 --config .runtime/tests/voice-input-receiver/session.private.json --report .runtime/tests/voice-input-receiver/basic.json
~~~

在 TextEdit 实窗逐字核对 `expectedInsertion` 的位置，并确认原文及另一份文稿完整。HTTP 校验覆盖原 ID 重传、冲突、乱序、错误授权、丢回执后的查询和重传。暂停后使用 `reject --sequence 20 --status 503 --code PAUSED`。恢复并关闭接收器面板后，把焦点切到另一份文稿，再使用 `held --sequence 20`，核对两份文稿均保持原样。设置非空选区后运行 `held --sequence 21`，核对全文和选区。用菜单栏退出后运行 `closed`。每条命令均带私有 `--config` 路径。把截图、窗口回读和脱敏 HTTP 报告统一放在 `.runtime/tests/voice-input-receiver/`。
