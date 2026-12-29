# ghrah-agent

ghrah-agent 提供项目、Room、工作区挂载、Agent 模板和受管 Agent 的应用服务及 Web 界面。仓库名称与安装身份分开。现有实例沿用 `ghrah_subject` 模块、服务 ID 和原数据目录。

## 离线构建

在 Linux x86_64 准备 Python 3.15.2、uv、Node 26、pnpm 12、mei 和 Bubblewrap。将 `python3.15` 与 `mei` 加入 PATH。预热 [Python 构建依赖](uv-build-constraints.txt)和 [Web 锁](web/pnpm-lock.yaml)对应的离线缓存。在本目录从干净检出运行以下命令，输出目录须尚未创建。

```sh
mei recipe build . --out dist/service
mei recipe build web --out dist/web
```

[服务配方](ghrah/recipe.toml)可单独运行，无需 Node。[Web 配方](web/ghrah/recipe.toml)可单独运行，无需安装服务。构建时用独立的宿主类型归档，共享运行中的 Observer 提供的 Vue。依赖目录和项目之间保留两级路径，避免 esbuild 写入的模块注释改变已有归档。

正式交付使用 [deliver.py](tools/deliver.py)。前四个参数是上游制品目录，内容和摘要见[输入清单](tools/inputs.json)。`KERNEL` 指向 Kernel 修订 5 的交付目录。脚本按摘要区分同名 wheel。`WHEELS` 是[运行依赖锁](tools/runtime-linux-x86_64.txt)对应的本地 wheel 目录。Observer 参数指向发布客户端 0.1.0 和宿主类型 0.2.0 的联合交付目录。

```sh
python3.15 -I -B tools/deliver.py --kernel "$KERNEL" --manager "$MANAGER" \
  --core "$CORE" --observer "$OBSERVER_SDK" --wheelhouse "$WHEELS" --out dist/release
(cd dist/release && sha256sum -c SHA256SUMS)
```

试构建须显式使用 `--development`。交付脚本验证干净环境中的安装、七组旧输入、Core 公开 API、无界面导入和客户端登记。交付目录包含两个系统包、服务 wheel、Core 导入清单、运行锁、来源记录和校验清单。

## 包、服务与写入权

| 包或入口 | 版本或职责 | 依赖及边界 |
| --- | --- | --- |
| ghrah-subject | 0.3.0-alpha.0 修订 8，wheel 0.3.0a0 | 依赖 Core 0.3.0-alpha.0 最低修订 7、Kernel 0.1.0-alpha.0 最低修订 4。联验组合使用管理器修订 14 |
| subject-project-web | 0.3.0-alpha.0 修订 18，导出 `subject` | 含 Agent 五页签工作台、分支管理与文件权限设置。联验使用 Observer 后端修订 9 和壳修订 6 |
| [subject](services/subject.toml) | 项目、Room 目录和成员、模板、Agent 关联、工作区挂载 | 独占 `project.sqlite3` 及各项目的 `.ghrah-workspaces.sqlite3`。Core 管理执行和消息事实，Init 管理运行意图 |
| [project-agent-runtime](services/project-agent-runtime.toml) | `ghrah_subject.agent_runtime.project_worker` | 由管理器启动的工作进程模板，使用组合显式提供的模型配置 |
| [subject-navigation](services/subject-navigation.toml)、[subject-instance-settings](services/subject-instance-settings.toml)、[subject-settings](services/subject-settings.toml)、[subject-agent-templates](services/subject-agent-templates.toml)、[subject-agent-manager](services/subject-agent-manager.toml) | 导航、实例、设置、模板和 Agent 管理页面 | 使用 `ghrah_subject.navigation_nodes` 登记。保留既有层级和路由授权 |
| [workspace-abilities](src/ghrah_subject/ability_packages/host.toml) | Workspace 文件系统和 Shell 的五份能力定义 | 由 Core 加载。实际可访问路径仍由项目挂载和逐项授权决定 |

## 核对能力版本和授权

在模板中为每个能力包选择一个版本。切换前可以逐项核对同名同类的保留项、移除项和未选中的新增项。模板只决定新建 Agent 时可选的范围。更新模板不会替换已有实例的授权。

要为已有 Agent 换版，在“能力管理”中选择目标版本，核对原来的授权、草稿和实际工具名。选择“取消，保留原版本”不会写入。新增成员默认未授权。旧实例有多个版本时，逐项操作保留其他引用。整包切换会统一到目标版本，同名成员有多个来源时以目标版已有记录为准，否则不推断授权。旧分支上的精确引用不会自动改用新版。

其他窗口已经修改授权或工具名时，页面保留草稿并显示最新状态。关闭草稿，按最新状态重新选择。管理员已拒绝的成员需要管理员重新授权。旧客户端缺少成员修订时不能保存，请配套升级 Core 和两个管理界面。

## 为 Agent 设置文件权限

新模板可选 [ghrah.fs 0.4.0](src/ghrah_subject/ability_packages/fs/0.4.0/ability.yaml)，按需授予列目录、分页读取、分页搜索和写入。旧模板和已授予的旧版本继续使用原有引用。切换版本后，请重新开始分页和申请写入。

在 Agent 的“能力管理”中打开“工作区与文件权限”。选择“启用快捷设置”，勾选项目工作区，指定默认工作目录，核对区内外的权限后保存。预选档位允许工作区内读写、区外只读。也可以选择仅工作区内只读、内外只读或完全文件系统访问。区外包含未选中的本机目录，可能涉及个人资料。移出列表后按区外规则处理。如需禁止访问，请将该项设为禁止。

文件工具授权、权限档位、逐项限制和挂载上限共同决定访问范围。固定排除路径、文件系统与账号权限始终生效。文件工具跳过链接、特殊文件和无法确认所有路径均获授权的多硬链接文件。写入仍须满足目标挂载的创建或审批规则。修改权限后立即重新核验，默认目录在下次运行绑定时生效。Shell 继续使用单独的显式路径授权。

Windows 支持本机固定盘和可移动盘上的目录枚举、读取、搜索和受管写入。路径可相对工作目录，也可使用带盘符的绝对路径。区外授权覆盖本机磁盘，仍会排除禁止访问的目录。网络共享、设备路径、短名别名、备用数据流和重解析点（含目录联接）不可用。Windows 的命令沙箱仍未接入。

## 配置与旧实例验收

只有 subject 通过[启动声明](launch-defaults-v1.toml)申请六个旧环境键。管理器传入已准入键及装配目录。应用解释数据库、项目根模板、托管 Workspace 根、能力安装根、模型库和日志级别。清单与环境指向不同值时拒绝启动。实例设置页只展示当前入口有依据的路径和保护范围。

自定义模型库需要在组合中显式提供给 Subject、项目工作进程、Core 和 Agentconf Client。参见[非默认模型库投影样本](tests/fixtures/model-projections.toml)。能力安装根也须给 Subject 和 Core 分别投影。只设置 Subject 环境变量不能改变其他服务的配置。

用可信的旧版和候选版测试安装代验收。两者均须包含 Observer、应用和管理器，且约定端口可用。使用新的输出目录，程序会创建匿名数据并顺序运行旧版、候选版、旧版。测试不会接管已有用户目录。

```sh
python3.15 -I -B tools/check_instance.py "$OLD_GENERATION" "$NEW_GENERATION" --out dist/replay
```

对采用模型投影样本的组合加 `--custom-agentconf`，另选输出目录。核对 `observed.json` 中的对象标识、目录、请求和表摘要。项目库版本保持 15。禁止两个服务同时写入同一数据根。程序回退须恢复配套管理器、应用与 Observer 组合并保留数据和配置。

**首次保存快捷设置前备份项目数据。** 已有实例继续保留原先的路径限制。首次保存新策略时，该项目的工作区库从版本 3 升到 4。旧程序无法读取新库。启用后如需退回旧程序，停机并恢复启用前的配套备份，另行保留之后的业务变更。上述旧实例重放只覆盖未启用快捷设置的回退。

通过[安装后的 Room 文件任务](tools/check_workspace.py)验证默认组合。用候选安装目录内的 Python 启动，测试自行建立临时项目和本机模型。模板从默认候选 `ghrah.core@0.6.0` 显式选择 `conversation` 和 `execute_tool`，所有文件工具来自 `ghrah.fs@0.4.0`。测试覆盖四档权限、跨工作区分页、转调写入的审批拒绝和批准、直接写入和撤销写入成员。随后核对错误版本撤权、过期提交、换版预览、实际工具名和重启后授权。两类冲突都须返回 HTTP 409，并保留具体错误码和执行效果。

```sh
"$NEW_GENERATION/env/.venv/bin/python" -B tools/check_workspace.py "$NEW_GENERATION"
```

## 许可与署名

本仓项目源码采用 [Apache-2.0](LICENSE)。[REUSE.toml](REUSE.toml) 沿用原仓的版权声明，文件头和相邻 `.license` 文件中的明确标注优先。外部依赖和随附材料各自保留上游许可。

迁仓时的 Git 作者署名包括 chenxya（另有同邮箱署名 ChenXYA）、AndrewY、dev、dengdeng1121、gcw_Nw1A9fs8、pen-duo、xiaoke。完整贡献记录见 `git log`。此处按历史记录致谢，版权归各自权利人所有。

仓内的 [Observer 宿主类型归档](web/src/vendor/ghrah-observer-web-0.2.0.tgz)保留上游 Apache-2.0 许可，版本和摘要见[输入清单](tools/inputs.json)。
