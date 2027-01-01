# 开发和发布

项目使用 React、TypeScript 和 Vite。安装 Node.js 22、pnpm 7.33.7 和 Python 3.10 以上版本。在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm run test:automation
python scripts/release.py
python scripts/release.py --verify
```

开发时使用 `pnpm run dev`。可通过 `WELEARN_API_SERVER` 指定本地题库。正式包固定使用 HTTPS，不能带开发令牌。生成新版本时同时修改 `metadata.json` 和 `package.json`。扩展的 `version` 必须高于上一版和所有已分发的测试版，`version_name` 和用户脚本的 `@version` 保持相同。

## 普通练习回归

用 `node --test --test-concurrency=1 scripts/backend-answers.test.cjs scripts/unified-practice.test.cjs` 检查原生参考、缺答案查询和页面回填。两次解析同一道题时，题干空位、共用材料、可见选项及内容路由应一致。选项换序后按显示内容重新定位，下拉框还要核对当前 `choiceN`。跨页、控件替换、答案冲突或已填写时须保留现场。

旧接口只对当前标签页内、脱敏后完全相同的收录批次合并请求。整批确认后保留摘要 5 分钟，最多 128 条。失败或收录数不完整不记为成功。查询不使用该缓存。统一练习协议仍按当前页重新判定，部分命中只回填全部空位都已核实的题。

## 本地打包

打包命令使用本地依赖，目标目录必须尚不存在。需要保留上一版时，可以执行 `python scripts/release.py release-next`，再运行 `python scripts/release.py --verify release-next`。默认输出目录为 `release/`。

- 扩展只打包明确列出的九个文件，解压后直接能看到 `manifest.json`。用 `scripts/web-beta-public-key.txt` 固定扩展 ID。这里只包含公钥。
- 用户脚本不压缩代码，保留原有名称和命名空间。React 和 React DOM 通过脚本头的 `@require` 加载。其他构建依赖及版本见 [package.json](../package.json) 和 [pnpm-lock.yaml](../pnpm-lock.yaml)。
- 本地课程存档、实际页面和个人配置不随仓库或安装包分发。仓库内的测试使用合成数据。另用独立浏览器配置实装扩展、油猴和脚本猫，分别验证旧版和候选版的查题、刷新与安装编号。课程页面仅使用本地样本，禁止测试提交。

## 用户脚本的统计模块

### 公开发布包

扩展和用户脚本都随包提供统计逻辑。公开构建固定开启普通练习适配与统计支持，忽略本机设置中的实验开关。只通过 HTTPS 读取版本、统计范围、采样率和停收策略。无有效策略时停报，查询和练习仍可使用。用户脚本在安装前通过 `@antifeature tracking` 声明用途。构建和复验均检查声明、包内队列以及是否混入远程模块加载器，见[脚本规范](https://greasyfork.org/en/help/external-scripts)和[脚本猫服务协议](https://scriptcat.org/zh-CN/terms-of-service)。

### 独立模块的本地测试

仅在隔离测试构建中显式设置 `WELEARN_TELEMETRY_MODULE=1` 测试签名、缓存和失败诊断。此模式的代码不进入公开安装包。仅 WELearn 用户脚本在构建时启用 `WELEARN_TELEMETRY=1` 且服务端策略允许时使用。扩展沿用包内实现。现有事件入口保留在主脚本，传给模块的只有临时对象标记、已校验的枚举与数字和批量提交函数。模块负责同一对象的事件去重和排队，主脚本再次校验批次和采样。模块本身应按主脚本同等标准审阅，签名校验不提供运行时隔离。

- [打包工具](../scripts/telemetry-module.cjs)从 [telemetry-events.ts](../src/api/telemetry-events.ts)生成独立 ES 模块。接口版本为 1，导出 `create(send)`，返回事件记录函数。禁止运行时依赖和外部导入。更新模块不能添加主脚本和服务端尚不支持的事件字段。
- 对接正式服务地址的实验构建固定使用[统计模块公钥](../scripts/telemetry-public-key.txt)，格式为 Ed25519 SPKI DER 的 Base64。实验构建可读取环境变量 `WELEARN_TELEMETRY_PUBLIC_KEY`。提供的值与文件不一致时构建失败，未提供时仍用文件。轮换实验公钥需要同步更新文件、变量与测试脚本。
- 离线签名命令为 `node scripts/telemetry-module.cjs --sign 2 0000000002.json`。密钥管理工具经标准输入提供 PEM，输出文件只含模块和签名，控制台只显示公钥。私钥不得进入仓库、CI、前端构建环境或网关。
- 其他后端可配置独立的公钥，未提供时只接受与源码匹配的第 1 版。用 `node scripts/telemetry-module.cjs --fixed 1 0000000001.json` 从同一份源码和锁定依赖生成。两种模式均拒绝用响应中的公钥或摘要建立信任。
- [加载器](../src/api/telemetry-module.ts)沿用 GM 存储和原有后端。版本检查每 15 分钟按需刷新，模块版本不变就复用缓存。下载和读取缓存时均校验，然后以 Blob URL 交给原生 `import()`，完成后释放 URL。严格 CSP 或缺少所需的 Web Crypto 能力时本页可跳过统计。已验证但导入失败的新版单独暂存，成功初始化后才替换可用版本。失败的统计不阻塞查题。
- 装包复测覆盖普通页、首次下载遇到严格 CSP、并发标签、重启、不可用和被修改的更新、正常升级与停收。发布前核对目标分发渠道对动态模块的要求。签名只证明模块来源，用户仍能读取收到的代码。

## 分支与合并

日常从 `develop` 建 `feat/主题` 或 `fix/主题` 分支，一个功能或修复对应一个提交。通过 PR 合入 `develop`。发版时从 `develop` 向 `master` 提 PR，检查通过后选 Create a merge commit，保留更新日志引用的提交。发版后将 `develop` 快进到 `master`。如有并行改动，通过 PR 同步。

`master` 和 `develop` 上的推送以及向它们提交的 PR 都会跑测试和打包，正式发布需另行操作。

## 发布

1. 在[版本说明](RELEASE.md)里按 Features 和 Bug Fixes 列出变化，每条链接到相应提交，原样追加到[更新日志](CHANGELOG.md)。在有完整历史的仓库运行 `python scripts/check-release-notes.py`，再核对权限、脚本头和升级顺序。检查 `SHA256SUMS`，用待发布的两份文件完成实装验证。
2. 从通过验收的 `master` 合并提交创建 Release 草稿。上传本次验收的 `.user.js` 和 `.crx.zip`，核对发布说明后再发布。普通推送和 PR 只测试与打包。
3. [正式脚本分发](../.github/workflows/distribute.yml)只跟随最新正式版。它校验版本、脚本身份、文件大小和 SHA-256，把原附件写到独立的 [dist 分支](https://github.com/SSmJaE/WELearnHelper/tree/dist)。禁止把该分支合回源码，也不要在源码分支另存一份构建结果。GitHub Actions 中用默认 `GITHUB_TOKEN` 创建 Release 不会触发下游发布事件，此时在 `master` 手动运行分发工作流，先核对再勾选更新。
4. [Greasy Fork 398601](https://greasyfork.org/zh-CN/scripts/398601) 和 [脚本猫 174](https://scriptcat.org/zh-CN/script-show-page/174) 在原条目同步[固定地址](https://raw.githubusercontent.com/SSmJaE/WELearnHelper/dist/WELearnHelper.user.js)。核对站点更新元数据和实际下载内容。Greasy Fork 仅允许增加指向原条目的两行更新地址。用户本机自动更新还取决于安装来源和管理器设置。
5. 站点同步延迟时先看推送投递记录，再重跑只读检查。如需手动恢复，在同一份已验收的正式附件上重跑分发。相同内容不产生新提交，拒绝同版本改包和降级。已分发的错误版本用更高的修复版本替代。

以下示例换成当次正式版标签。第一条只显示预期变动。第二条适用于获准写入分支的维护者。最后一条只在全部通过时写入新的核验文件。

```sh
python scripts/release_channel.py v1.3.0
python scripts/release_channel.py v1.3.0 --apply
python scripts/check_distribution.py v1.3.0 --receipt distribution-1.json
```
