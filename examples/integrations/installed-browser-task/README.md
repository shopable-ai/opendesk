# 桌面 Recipe 调用已安装浏览器任务

第一次查看请从[协作使用地图](../../../docs/plans/browser-automation/desktop-browser-usage-guide.zh-CN.md)开始，可直接对照输入、网页显示和桌面回执。下面是开发环境的复跑步骤。

此示例由桌面读取一个订单 ID，GrayDove 的已安装 Controller Task 在本机测试网页查单并校验页面值，桌面确认原运行的持久结果和资源释放后才写业务回执。使用现有 Recipe、Go Browser bridge 与 Browser 安装合同。[运行证据和范围](../../../docs/plans/browser-automation/desktop-installed-task-flow.md)。

在桌面仓库根目录执行，使用桌面 `./opendesk` 和已连接开发服务的 Browser `dist/development`。用新的独占 Chrome for Testing Profile，仅加载当前 GrayDove；按[Go Native Host 文档](../../../docs/integrations/browser/native-messaging-host.zh-CN.md#首次安装新的独立安装无-node-host)为该 Profile 注册命名实例。实例名须为 `desktop-flow-<小写字母和数字>`，Chrome、CLI 和 Recipe 使用同一实例。用扩展原入口授予 Native Messaging 和准确测试站点权限，并保持实际 Side Panel 开启。

在一终端启动下面的服务；可换用其他空闲端口。服务只接收 loopback 上的 `/orders`。

```sh
node --input-type=module - 43111 <<'JS'
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
const html = readFileSync('examples/integrations/installed-browser-task/orders.html');
createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/orders') return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store'}).end(html);
}).listen(Number(process.argv[2]), '127.0.0.1');
JS
```

在另一终端，用 Browser 原 Task 合同对 [controller.js](controller.js) 生成候选。将三个参数分别替换为 Browser 仓库绝对路径、实际网页 Origin 和新的候选文件路径：

```sh
node --input-type=module - /absolute/opendesk-browser http://127.0.0.1:43111 /absolute/test/candidate.opendesk-task.json <<'JS'
import {readFile, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const [browser, origin, out] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(origin) || new URL(origin).origin !== origin) {
  throw new Error('Expected an exact loopback fixture origin');
}
const {createTaskPackage} = await import(pathToFileURL(browser + '/src/platform/tasks/contract.js'));
const source = await readFile('examples/integrations/installed-browser-task/controller.js', 'utf8');
const manifest = {
  format:'opendesk.task.v1', taskId:'example.desktop-order-verification', version:'1.0.0',
  title:'Desktop order verification', description:'Verifies an order on the isolated loopback fixture.',
  author:'OpenDesk', source:'local-demo', siteOrigins:[origin], permissions:['page.automation'],
  entryFormat:'async-main', program:{revision:1, sourceHash:createHash('sha256').update(source).digest('hex')},
  paramsSchema:{type:'object', properties:{orderId:{type:'string', title:'Order ID', minLength:1, maxLength:32}},
    required:['orderId'], additionalProperties:false}
};
await writeFile(out, JSON.stringify(await createTaskPackage(manifest, source), null, 2) + '\n', {flag:'wx'});
JS
```

1. 打开 `/orders`，用任务目录导入候选。在开发入口用相同的源码与 revision 手动运行草稿，输入 `{"orderId":"ORD-104"}`。在任务目录按原入口验证该持久运行、设为本地可安装，完成安装审阅。核对实际安装条目与候选的 manifestHash，再从对应 manifest 记录 `taskId/version/sourceHash/revision`。每个新的 Origin 需在独占 Profile 重新办理审阅；无需动态 `task.list`。
2. 用 `./opendesk browser connections` 选本次 Go connection；经同一 connection 的 `bridge.status` 查当前 Side Panel 的 `registrationId`。打开空输入的新 `/orders` 文档，然后将 `{"registrationId":"实际 ID"}` 放入请求文件，调用 `./opendesk browser --connection "$connection" target.current --file "$host_request" --request-id "$target_request_id"`，取回完整 `result.target`。页面重新导航后必须重新取目标；本 Task 的输入操作需要空输入。
3. 每跑一笔，用一个现有的空输出目录。配置 JSON 包含 `connection` 和 `registrationId` 字符串、`installed` 对象（实际 `taskId/version/sourceHash/revision`）及 `target`（本次原样回读的目标）。输入 JSON 包含 `{"orderId":"ORD-104"}`。运行：

```sh
OPENDESK_NATIVE_INSTANCE="$test_instance" \
ORDER_FLOW_CONFIG="$config_json" ORDER_FLOW_INPUT="$input_json" ORDER_FLOW_OUTPUT="$output_dir" \
  ./opendesk -no-ui -script examples/integrations/installed-browser-task/flow.js
```

正常输出 `desktop-result.json`，并保留准入和轮询文件。核对页面实际订单、状态、金额与桌面文件、浏览器持久 Run/Result。基准：`ORD-104 / paid / USD 18.40`，`ORD-207 / pending / USD 71.25`。用新的空白订单文档、配置和输出目录复跑第二笔。旧文档应在桌面目标重核阶段停止，无桌面结果。若准入或终态未知，依据原回执查同一 admission/Run；先解决原运行状态，再开始另一笔业务。完成时关闭本次独占 Chrome 和测试网页服务。
