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
