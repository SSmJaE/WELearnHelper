# 开发和发布

项目使用 React、TypeScript 和 Vite。安装 Node.js 22、pnpm 7.33.7 和 Python 3.10 以上版本。在仓库根目录执行以下命令。

```sh
pnpm install --frozen-lockfile
pnpm run test:automation
python scripts/release.py
python scripts/release.py --verify
```

开发时使用 `pnpm run dev`。可通过 `WELEARN_API_SERVER` 指定本地题库。正式包固定使用 HTTPS，不能带开发令牌。生成新版本时同时修改 `metadata.json` 和 `package.json`。扩展的 `version` 必须高于上一版和所有已分发的测试版，`version_name` 和用户脚本的 `@version` 保持相同。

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
2. GitHub Actions 只运行测试、打包和上传构建产物。将通过验证的 `master` 合并提交作为发布目标，在 GitHub Releases 创建草稿。附上 `.user.js` 和 `.crx.zip` 原文件，核对发布说明后发布。
3. 确认 GitHub 最新正式版指向目标版本。再运行 [MyUserScripts 同步工作流](https://github.com/SSmJaE/MyUserScripts/actions/workflows/main.yml)，核对 [固定脚本](https://github.com/SSmJaE/MyUserScripts/blob/master/release/WELearnHelper.user.js) 与正式版字节相同。
4. 分别检查 [Greasy Fork 398601](https://greasyfork.org/zh-CN/scripts/398601) 和 [脚本猫 174](https://scriptcat.org/zh-CN/script-show-page/174)。在原条目更新并检查实际安装文件，避免重复创建脚本。比较 Greasy Fork 版本时仅忽略网站加入的 `@downloadURL` 和 `@updateURL` 两行。浏览器管理器的自动更新还受安装来源及本机设置影响。
5. 若发现问题，先停止后续分发并保留原始产物。已推送的脚本需要用更高的修复版本更新，单纯下架无法让已安装的版本自动降级。
