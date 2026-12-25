package toolbar

//go:generate go run ./cmd/iconmapgen -source ../assets/toolbar-icons-v1.json -go-out icons_generated.go -objc-out ../machost/toolbar_icons_generated.inc -host-go-out ../machost/toolbar_icons_generated.go -ts-out ../../../types/FloatingWindowIconKey.generated.d.ts
//go:generate go run ./cmd/stylegen -cs-out ../winhost/ToolbarStyle.g.cs -objc-out ../machost/toolbar_style_generated.inc
