info.md

相关参考信息


所以我不推荐单独把 Qwen3.6 当最终方案。
更合理的方案是：
通用代理脑：Qwen3-VL-30B 或 UI-TARS-2
高精度点击定位：GUI-Actor
执行层：浏览器优先 Playwright
桌面优先 macOS Accessibility / 原生控件树
截图坐标点击只做兜底

这套比“单上一个视觉模型”明显更强。

