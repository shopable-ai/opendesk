# 通过 CLI 和 MCP 批量编辑提示词

先在 macOS 启动 Runtime 2.6.0 或更新版本的「提示词快捷栏」。从仓库根目录打开源码入口的命令如下。菜单入口应在已安装的 OpenDesk 中打开快捷栏。

```bash
./dist/development/opendesk -app ./apps/codex-prompt-shortcuts -console-mode script
```

在另一个终端从仓库根目录发现当前实例。根据本次选择的入口，先把 `$package_path` 设为预期的源码包目录或安装包目录。核对发现结果的包路径、库路径和版本，再使用对应的 instance ref。源目录和同包 ID 的安装副本可以共享单实例租约。若源码启动唤回了安装版主实例，保留预期的源码包路径，调用会在分发前拒绝该实例。

```bash
./dist/development/opendesk app automation list --json
```

由同一系统账号下的使用者运行一次授权。把 `$ref` 设为已核对的实例标识。把 `$credential_file` 设为用户私有目录中尚未使用的文件名。宿主把凭据写入该文件。对只需要浏览名称和顺序的客户端，只授予 `metadata.read`。需要读取已有完整正文时才加 `content.read`。

```bash
./dist/development/opendesk app automation grant "$ref" --package "$package_path" --client local-editor --scopes metadata.read,config.write --credential-file "$credential_file" --json
```

注册权限包含 `config.write` 的操作都必须提供 `--package`，包括预览、提交、状态查询和撤销预览。纯读取操作可省略该参数。传入的路径会转为绝对路径并解析符号链接，再与实例实际包路径核对。缺少必需路径或路径不匹配时返回 `TARGET_MISMATCH`。

列出词条和当前 revision。批处理先按发现结果中的 schema 编写 JSON 并运行预览。`operations` 按数组顺序应用。现有词条通过稳定的 `id` 指定，排序通过 `beforeId` 指定锚点，`null` 表示末尾。预览适用于新增、局部更新、启停、移动和删除。

```bash
./dist/development/opendesk app automation call "$ref" prompts.list --package "$package_path" --credential-file "$credential_file" --json
./dist/development/opendesk app automation call "$ref" prompts.preview --package "$package_path" --credential-file "$credential_file" --input "$batch_file" --json
```

确认预览后，把返回的 `previewId` 和 `requestId` 原样放入 `$apply_file`。提交超时或者连接断开时，用同一授权凭据和原 `requestId` 调用 `prompts.status`，需要 `config.write`。结果中的 `savedRevision` 表示词库已读回，`ui` 报告各界面的实际应用状态。撤销用 `prompts.undo` 生成新的预览和请求标识，再走同一个提交命令。

```bash
./dist/development/opendesk app automation call "$ref" prompts.apply --package "$package_path" --credential-file "$credential_file" --input "$apply_file" --json
./dist/development/opendesk app automation call "$ref" prompts.status --package "$package_path" --credential-file "$credential_file" --input "$status_file" --json
```

受信的本机 MCP 客户端从仓库根目录启动配套的 stdio 服务。用 `tm_app_automation_list` 取得同一组版本化 schema。用 `tm_app_automation_call` 传入 `instanceRef`、`operation` 和同一份 `input` 对象。调用参数 `expectedPackagePath` 与 CLI 的 `--package` 遵循相同规则。启动参数中的路径应指向本客户端的私有授权文件。CLI 与 MCP 使用同一授权可以交接预览和回执。

```bash
./dist/opendesk-mcp --app-automation-credential-file "$credential_file"
```

撤销该客户端授权时，明确指定运行中的实例和包路径。

```bash
./dist/development/opendesk app automation revoke "$ref" --package "$package_path" --client local-editor --json
```

已有预览只适用于生成它的运行实例。进程重启后重新发现同一包和库，使用匹配授权查询原请求的持久回执。
