# Website Mirror Lab

基于 Node.js + TypeScript + `http-proxy-middleware` + `tough-cookie` + `http-cookie-agent` + `cheerio` + `css-tree` + `Playwright` 构建的完整本地网站镜像实验室。

## 工作目录与启动命令

从仓库根目录运行：

```bash
cd lab/website-mirror
npm run typecheck
npm run start
```

- 网站 A（模拟业务站）：`http://127.0.0.1:3001`（测试账号 `test001 / 10001` 张三、`test002 / 10002` 李四）
- 网站 B（镜像站）：`http://127.0.0.1:3002`

仅运行镜像站 B（指向外部已授权白名单目标站点示例）：

```bash
MIRROR_UPSTREAM_ORIGIN="https://example.com" \
MIRROR_ALLOWED_UPSTREAMS="https://example.com" \
MIRROR_SESSION_CHECK_PATH="" \
npx tsx src/cli.ts b-only
```

## 端到端 UI 与隔离验收

```bash
cd lab/website-mirror
npm run test:e2e
```

运行结果与截图保存于 `.runtime/tests/website-mirror/`。
