---
name: bump-opendesk-version
description: 更新或核对 OpenDesk 主产品版本号。用于明确指定新版本，以及交付改变桌面应用或 Runtime 行为的 OpenDesk 产品更新。独立的 Script App、扩展和依赖各自维护版本。
---

# 更新 OpenDesk 产品版本

1. 从仓库根目录读取 `VERSION` 和相关 Git 差异，确认当前版本及本次交付是否已经选定目标。优先使用用户指定的版本。未指定时按 SemVer 递增：兼容修复递增 PATCH，兼容功能递增 MINOR，破坏兼容性的变更递增 MAJOR。同一次交付共用一个目标版本。
2. 将同一个不带 `v` 前缀的版本写入根目录 `VERSION`、`pkg/runtimeversion/version.go` 的 `Current` 和 `apps/opendesk/opendesk.app.json` 的顶层 `version`。平台构建默认读取 `VERSION`，普通 Go 构建使用 `Current`，桌面应用清单声明 App Mode 产品版本。兼容性下限、测试 fixture 和历史记录保留各自的语义。
3. 从仓库根目录运行 `go test ./pkg/runtimeversion`，确认 `TestProductVersionSourcesStayAligned` 通过。检查差异并报告目标版本。需要实际发布时，按 `docs/maintenance/release-artifact-workflow.md` 处理构建产物和 Git tag。
