# ghrah-agent 开发约定

- 本仓是项目应用和受管 Agent 的唯一源码维护仓。由 Agent 应用维护者在 `main` 或从它派生的分支上维护源码、测试、声明和配方。`migration/subject` 保留已验收的导入点。原 monorepo 的 `ghrah-subject/` 副本已冻结，不再回写。
- `src/ghrah_subject/` 保存应用实现，`services/` 维护服务、路由与工作进程声明，`web/` 维护严格 TypeScript 界面和宿主类型依赖。
- 独立交付[项目服务](ghrah/recipe.toml)和[项目界面](web/ghrah/recipe.toml)。保留系统包 `ghrah-subject` 与 `subject-project-web`、Python 模块 `ghrah_subject`、服务 ID、权限、`GHRAH_SUBJECT_*` 和数据路径。修改服务声明时一起核对启动输入、消费契约和 Web 路由。禁止把用户数据库或本机配置带入归档。
- 本仓维护项目和 Workspace 数据、项目工作进程、模板及 Workspace 能力定义。Core 持有执行和消息事实，服务管理器协调进程，Observer 提供展示与路由。跨仓联验使用锁定的公开制品，组合选版与升级验收归发行仓。
- Python 使用 uv 和 Python 3.15，公开函数带类型与中文说明。生产文件上限 600 行，测试文件上限 800 行。Web 使用 Node 26 和 pnpm 12。文档和提交描述使用中文。
- 按 [README](README.md) 进行离线构建和安装代回读。单独运行 `pnpm --dir web install --offline --frozen-lockfile --ignore-scripts`、`pnpm --dir web run build` 和 `pnpm --dir web run test:unit` 检查界面。
- 在已安装对应 wheel、Observer 发布客户端、pytest 和 pytest-asyncio 的环境中，用 `python -I -m pytest -o asyncio_mode=auto -o asyncio_default_fixture_loop_scope=function tests/test_subject_launch.py tests/test_project_management.py -q` 检查启动和旧库。用 `tools/check_instance.py` 在隔离目录中复验默认与非默认模型库。原工作树中的测试只用于复核历史组合。

## 版权与 SPDX

- 按 [README](README.md#许可与署名) 保留原署名。新增源码优先在文件头写明真实的 `SPDX-FileCopyrightText` 和 `SPDX-License-Identifier`。不能写注释时用相邻的 `.license` 文件或 [REUSE.toml](REUSE.toml) 中的明确路径。不要从 Git 作者名推定版权归属。
- 引入或更新外部材料时核对出处、版本、许可、版权和适用的 NOTICE。保留上游声明，避免套用项目默认署名。同步核对包清单及 [LICENSE](LICENSE) 与 [标准许可副本](LICENSES/Apache-2.0.txt)，在仓库根运行 `reuse lint`。
