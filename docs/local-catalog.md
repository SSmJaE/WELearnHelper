# 本地开发目录采集

该功能是独立的 Chromium MV3 开发扩展。默认关闭，公开用户脚本和扩展入口均无引用。开发时在仓库根目录执行以下 PowerShell 命令。

```powershell
$env:WELEARN_LOCAL_CATALOG='1'
$env:WELEARN_API_SERVER='http://127.0.0.1:18789/api'
pnpm exec vite build --mode development --config build/vite.local-catalog.ts
pnpm exec node --test scripts/local-catalog.test.cjs
```

开发目录为 `dist-local/catalog`。仅接受显式的 localhost 或 127.0.0.1 的 /api 地址。独立后台直接 POST 到 `/api/welearn/v2/catalog/`，不调用会自动附加凭据的公共请求层，不接受跳转。后端需允许本机无凭据写入。[联调 JSON](local-catalog.synthetic.json) 合并展示两类字段，实际按目录和练习分别发送。

仅从桌面课程页的 cid 或 courseid 和可见 SelectSCO 目录获取结构。要求明确的 data-scoid 或单一字面量参数，按顺序展平，无法确定层级时省略 parent。仅处理与当前 #contentFrame 地址摘要一致的直接子框架，以选中 SCO 为 page.id 和 node。支持有明确 ID 和静态题干的 ET 选择、判断及 ADL 选择。其他布局、需要另行加载材料的题型和身份不明的页面均跳过。未验证真实页面。

目录最多 1000 个节点，单页最多 300 个控件。每份目录和每页练习分别整批发送，避免截断后生成错误的目录或练习版本。超出 1,000,000 字节则整批跳过。后台最多同时发送 4 批，内存保留最近 256 批的内容摘要，后台重启后清空。请求 5 秒超时，失败至少 30 秒后随下一次自然刷新重试。无持久队列。后端启动时需在本地来源白名单中指定本次加载的扩展 ID。
