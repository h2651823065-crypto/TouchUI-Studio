# 版本管理与 Git 工作流

本文说明如何在不污染第一版（`v1.0.0`）的前提下继续优化和新增功能。仓库已按此模型初始化：

- `main`：只保存**已发布稳定版**。当前指向 `v1.0.0` 对应的提交，后续不直接提交功能代码。
- `v1.0.0`：附注标签（annotated tag），指向首个稳定版；标签一旦推送不应移动或删除。
- `develop`：日常开发集成分支。优化与新功能先进入 `develop`，稳定后再合并到 `main` 并打新标签（`v1.1.0`、`v2.0.0` 等）。

> **当前状态（2026-12-21，v1.1.0 已发布；1.2.0 开发完成待验收）**：`main` 与已发布的 `v1.1.0` 标签仍指向 1.1.0 合并提交 `a5c5ef0`（`v1.0.0`（`feeb349`）保持不变）。**1.2.0 的全部改动只提交在 `develop` 分支**（矢量图形/扩展中心、串口调试、3D 姿态与陀螺仪模拟、嘉立创风格 UI、三角剖分与像素级 LVGL 夹具等），**尚未合并到 `main`、未打 `v1.2.0` 标签、未上传 1.2.0 Release**。验收通过后按第 2 节流程发布 1.2.0；`1.2.0` 安装包与便携版已生成在本地 `release\`（不进入 Git），发布时作为 GitHub Release 附件上传。

## 1. 日常开发（新功能 / 优化）

```bash
git switch develop
git pull                                    # 如果已配置远程

git switch -c feature/auto-layout           # 每个功能单独分支，名字自定
# ... 编辑代码、测试 ...
npm run typecheck && npm run test
git add -A
git commit -m "feat: 添加自动布局基础实现"

git switch develop
git merge --no-ff feature/auto-layout       # 功能完成并验证后合回 develop
git branch -d feature/auto-layout
```

合并前建议至少运行 `npm run typecheck && npm run test`；涉及导出、LVGL 生成或 Electron 的改动请运行对应 `npm run verify:*` 或完整 `npm run verify:all`。

## 2. 发布新版本

```bash
# 在 develop 上确认全部验证通过（1.2.0 对应 npm run verify:all 全绿 + electron:build 已生成 1.2.0 安装包）
git switch main
git merge --ff-only develop                # main 只做快进合并（或通过 PR 合并）
git tag -a v1.2.0 -m "TouchUI Studio 1.2.0"
git push origin main develop
git push origin v1.2.0
```

- `v1.0.0`、`v1.1.0` 标签保持在原提交不动。
- 1.2.0 发布后到 GitHub Releases 新建 `v1.2.0`，上传 `release\TouchUI Studio-Setup-1.2.0.exe` 与 `release\TouchUI Studio-Portable-1.2.0.exe`（可选附 `exports\v12-export.zip` 作为验证工程示例；发布说明可参考 `exports\release-notes-v1.2.0.md`，该文件在 `.gitignore` 的 `exports/` 下，不进入仓库）。
- 1.2.0 的验证口径：`npm run typecheck`、`npm run test`（8 文件 113 项）、`npm run verify:e2e`（172 项）、`npm run verify:lvgl`（示例 93 + 1.1 夹具 116 + 1.2 图形夹具 75 + 3 模板语法检查，共 6 步）、`npm run verify:arm`、`npm run verify:electron`（13 项，需先 `npm run electron:build` 生成 1.2.0 产物）。`docs/测试报告.md` 第 13 节有本轮实测数据。
- 安装包（`release/*.exe`）不进入 Git 历史（已在 `.gitignore` 中排除），需要分发时上传到 **GitHub Releases** 作为附件。
- 如果只想给第一版打补丁（不引入 develop 上的新功能）：`git switch -c hotfix/v1.0.1 v1.0.0` → 修复 → 运行验证 → `git switch main` 合并并打 `v1.0.1` 标签。

## 3. 找回 / 对比第一版

```bash
git switch main                             # 查看第一版（只读使用，不要在此直接改代码）
git diff v1.0.0..develop --stat             # 查看第一版到当前开发的全部改动
git switch -c restore-v1 v1.0.0             # 基于第一版建一个临时分支做实验
```

本地另存了离线备份包 `exports/git-backup/TouchUI-Studio-v1.0.0.bundle`（被 `.gitignore` 忽略、不随仓库上传），包含 `main`、`develop` 与标签；需要时可用 `git clone exports/git-backup/TouchUI-Studio-v1.0.0.bundle restored-repo` 还原。

## 4. 上传到 GitHub（首次）

先在 GitHub 网页新建一个**空仓库**（不要勾选 README/.gitignore/License，避免与本地历史冲突），然后执行：

```bash
git remote add origin https://github.com/<你的用户名>/<仓库名>.git
git push -u origin main
git push -u origin develop
git push origin v1.0.0
```

推送时 Windows 凭据管理器（Git Credential Manager）会弹出浏览器登录完成认证。

## 5. GitHub 上建议开启的保护

在仓库 **Settings → Branches / Tags** 中：

1. 为 `main` 添加分支保护规则（Branch protection rule）：禁止直接 push、禁止强制推送、要求通过 Pull Request 合并。
2. 为 `v*` 标签添加保护规则（Tag protection rule），防止误删/移动已发布版本。
3. 日常在 `develop` 或功能分支提交，通过 PR 合并到 `main`。

## 6. 仓库内容说明

- **纳入版本管理**：`src/`、`electron/`、`scripts/`、`docs/`、`screenshots/`、`public/`、`index.html`、配置文件、`package.json` / `package-lock.json`、`vendor/lvgl-8.3.11` 的根头文件与 `src/`、`vendor/fonts/`。
- **不纳入版本管理**（见根目录 `.gitignore`，可随时重新生成）：`node_modules/`、`dist/`、`release/`、`exports/`、`userdata/`、`*.tsbuildinfo`、日志、`vendor/lvgl-8.3.11.tar.gz` 以及 LVGL 的 `demos/examples/docs/tests/env_support/scripts`（验证脚本只编译 `vendor/lvgl-8.3.11/src`）。
- 克隆仓库后：`npm install` → `npm run test`（会写出 `exports/v11-export.zip`、`exports/v12-export.zip` 与 `exports/templates/*.zip`）→ `npm run verify:e2e`（生成示例导出 ZIP、`exports/e2e-project.touchui.json` 与 11 张 E2E 截图）→ `npm run verify:lvgl`（示例 93 项 + 1.1 夹具 116 项 + 1.2 图形夹具 75 项 + 3 个模板语法检查，共 6 步）→ `npm run verify:arm` → `npm run electron:build`（生成 `release/win-unpacked`，1.2.0 产物为 `release/TouchUI Studio-Setup-1.2.0.exe` 与 `release/TouchUI Studio-Portable-1.2.0.exe`）→ `npm run verify:electron`。以上全部可一条 `npm run verify:all` 串行完成。
