# ghrah-agent

ghrah-agent 提供默认助手私聊、项目、Room、工作区挂载、Agent 模板和受管 Agent 的应用服务及 Web 界面。仓库名称与安装身份分开。现有实例沿用 `ghrah_subject` 模块、服务 ID 和原数据目录。

## 给小九发第一条消息

在启用完整 Agent 能力的组合中，打开 Agent 即可给小九发消息。上次选中的项目和标签会保留在「项目工作台」，需要时从对话侧栏打开。指定 Room 的链接和借用中的窗口仍进入对应工作台。对话列表读取失败时可以原地重试。只有一个模型时自动选中，有多个时在发送按钮旁选择。没有模型时，点发送按钮旁的“连接模型”打开 AgentConf Client。选供应商，按需填写连接信息并启用模型。点“返回对话”后自动刷新列表，草稿和输入焦点保留。已有模型时，展开模型菜单，点底部的“模型设置”即可打开连接页。已发出的对话沿用原模型，端点失效时可重连或选择其他模型。首次发送时才会装配助手和分支。超时后用原消息重试可取回同一次投递的回执。助手被手动停用后，需要明确选择“启动并发送”。

使用支持流式输出的 OpenAI 兼容 Chat Completions 或 Responses 端点时，私聊和 Room 会在回复完成前展示正在生成的文字。长回复预览保留最近 8 KiB，开头的省略号表示前文已收起。完成后可阅读完整的 Markdown 回复。停止或失败会撤回未完成的文字。此组合使用 Core 修订 34 和 Web 修订 41。项目服务从修订 14 开始支持 Chat Completions，从修订 15 开始支持 Responses。旧组合保留整条回复。

私聊和 Room 可在「思考过程」中逐段查看 Chat Completions 端点返回的 `reasoning_content` 和 `reasoning` 文本。两个字段分别保存，内容相同时只显示一次。公开摘要单列为「思考摘要」，只有信号时显示「已思考」。点击「收起过程」或「查看过程」切换显示。非流式端点完成后才能看到文本。

思考文本与回复正文分开，沿用会话的读取权限，不附加到后续模型输入。Room 中有权查看该轮详情的用户也能看到思考文本。实时预览每个字段最多显示最近 8 KiB。完整且已采用的步骤可在重启后回看，长记录按块读取。没有结果映射窗口的旧内核受单帧预算限制，长思考可能截断。旧版仅记录思考信号的历史无法补回原文。回退至 Core 修订 34 之前须恢复配套的升级前备份。

## 发送附件

点击输入框左下角的「+」多选文件，也可以拖入文件或粘贴图片。每条消息最多 7 个附件，单个文件不能是空文件，最大 8 MiB。上传完成后，可以只发附件，也可以附上要求，例如“把这份会议记录整理成行动清单”。历史消息支持预览图片和下载原文件。能否理解图片或读取某种文件取决于模型和运行方式。

发送时，默认助手会将选中的附件复制到当前可直接新建文件的工作目录，路径为 `attachments/<附件编号>/<原文件名>`。同名附件分别保存，保留原始下载。其他能访问该目录的对话也能看到副本。切换目录不会搬迁副本，撤销访问不会删除文件。若同一附件的副本已被改动，请重新上传。

有文件读取工具时，模型会获得相对路径，可按页读取文本。支持视觉的模型仍可直接查看图片。保存二进制文件不代表助手能够解析它。目录只读、文件访问已关闭或没有读取工具时沿用原有附件通道，文本须为不超过 64 KiB 的 UTF-8 文件。

选中文件后会立即上传到当前实例。新对话会以首个有效文件名准备独立的 Room，发送前不会出现在最近对话里。上传失败时可重试。点「×」只从待发消息中移除附件，已上传的文件仍保存在实例中。添加附件不会授权助手访问文件所在的目录。

## 查看执行过程

私聊直接显示 Markdown 答复。有工具调用时，点「查看过程」可按顺序查看 Skill、读写文件等操作和结果。收起过程仍能阅读完整答复、查看文件和处理审批。图标随实际工具状态更新，短操作可能直接显示完成。

## 继续一段对话

从“最近对话”打开历史，点顶部“加载更早的消息”向前翻页。点标题右边的“•••”改名或归档。归档保留消息和草稿，在“最近对话”下拉菜单切换到“已归档”即可查看，恢复后可以续聊。草稿沿用当前窗口的存储规则。

输入框底部可切换模型。下一次发送时只修改本对话的模型，继续使用原上下文。其他窗口已切换模型时，系统保留输入并提示核对。回复中仍可起草下一条消息，等待结束或点“停止回复”后即可继续发送、切换模型或归档。等待执行的消息尚未生成可停止的轮次，此时不会停止整位助手。

点击输入框底部的模型名，在同一个菜单里选模型和推理强度。换模型时恢复默认，菜单保持展开，可接着选档。启用推理的模型提供默认、低、中、高、Max 五个候选档位。「默认」沿用端点设置，Max 按 `max` 提交。各模型支持的档位不同，端点明确拒绝时请换档或选回默认后重新发送，系统不会自动重发。

改动从下一条消息起生效，只影响当前会话。草稿与未确认的重试会保留原选择。回复期间不能修改推理强度。

每个 Subject 主库只认领一位小九。新对话使用独立的空分支，续聊沿用该对话的模型和历史。默认启用 `ghrah.core@0.6.0` 的 `conversation`，完整组合还会自动准备文件工具和会议技能。点击“项目工作台”可继续管理其他项目，原有 Room 链接、外借 Room 和已选项目仍进入原工作台。

小九需要澄清任务时，可在原对话提出一至三个问题。填写文本、选择选项或补充其他答案后，点击「提交答复」即可继续。点击「取消提问」会将取消结果交给小九，点击「停止回复」可中断整轮。刷新或重启后可以回到原对话继续答题。未提交的答案只保留在当前表单中。回答问题不会批准命令或文件写入。

项目服务与 Web 须配套升级至修订 41。开放 Room 人工答复和助手成员查询、更新后，小九在首次发送时默认装配 `ghrah.human_input@0.1.0/ask`，已有助手在升级后下次发送时补齐。问答独立于文件、命令和技能面板。配套的 `ghrah.core@0.6.0/read_payload` 只能按引用读取当前分支的折叠正文，可用于取回长答复。已有同名绑定或撤权决定保留，手动移除后不会随新对话恢复。

## 把会议记录交给小九

选择支持工具调用的模型，点击“整理会议记录”，粘贴材料后发送。也可以直接发“请把会议记录整理成行动清单，保存为 Markdown。周五发布说明，负责人未定。”生成文件后，在这条回复下点文件名查看原文，或下载 Markdown。若文件被改动、移走或撤销访问，原卡片不会打开其他内容。

## 在侧栏管理工作区和会话

打开小九时，优先恢复本标签页选中的会话或新会话草稿。没有选择记录和草稿时，打开最近一段未归档的会话。侧栏按完整目录路径分组，点击组名可以展开或折叠。窄屏下点击左上角的菜单按钮打开侧栏。输入框下方只显示当前目录和权限。

- 顶部“新会话”使用“助手文件”。要在指定工作区开始，点组名旁的“＋”。不同工作区的新会话草稿分开保存。
- 在“新会话”下方按标题搜索，匹配的分组会临时展开。搜索框中按 Esc 清空，恢复原来的折叠状态。搜索覆盖尚未翻到的会话。
- 搜索框右侧可按最近活跃、最早活跃或标题排列组内会话。活跃顺序以最后一次确认发送为准。筛选默认显示未归档会话，也可以只看已归档或查看全部。搜索、排序和筛选保留当前打开的对话。
- 点击管理行最右侧的“新建工作区”，选择已有文件夹或输入九夏服务所在机器上的绝对路径。确认新会话的默认权限后会直接打开该组的空白会话。默认只读，勾选允许修改后才可写。工作区会在服务端保留，无需先发消息。旧会话按已有目录分组，第一次为该组创建新会话时才需确认默认权限。
- 工作区行的“•••”设置新会话权限。已经发送过消息的会话保留各自的权限。其他窗口改了默认权限时，旧草稿会保留，点击该组“＋”核对最新权限再发送。
- 当前会话行的“•••”可以单独调整该对话的目录、权限或撤销访问。普通切换须等回复结束或先停止回复。明确撤权会阻止后续访问，已完成的操作不会回滚。浏览其他组和会话不影响正在工作的分支。

同一目录的会话可以看到彼此写入的文件。切换到别处不会删除文件，打开旧卡片须先切回原目录。已读入对话的文字会留在上下文中。目录离线或身份变化时请重新核对，助手不会自行改用其他目录。

### 在授权范围内执行命令

Linux 上的小九使用 Bubblewrap 在禁网沙箱中执行命令。命令可以直接读取已授权的目录。**允许写入也意味着命令可以直接新建、覆盖或删除其中的文件。** 只读目录保持只读。文件工具的覆盖确认规则不变。

需要访问额外目录时，`execute_command` 可用 `extra_read_dir` 或 `extra_write_dir` 指定一个已存在的绝对路径，并用 `request_reason` 说明原因。区外的绝对 `working_dir` 默认申请只读访问。没有理由时返回是否可申请，不执行。审批卡展示原命令、原因、目录、读写范围和超时，批准只对本次调用生效。已授权范围内的重复声明不会触发审批。不能临时解除已有挂载的只读限制、跨用其他对话的挂载、访问受保护路径或开启网络。

只在命令文本里写路径不会增加挂载。命令越界时由沙箱限制访问，不根据错误输出扩大权限或自动重跑，避免重复已经完成的部分操作。

撤销本对话的工作区访问会停止这段对话内的在途命令，其他对话不受影响。已经写入的文件不会自动恢复。Windows 的 PowerShell 7 兼容模式需按实例单独启用。隔离不可用时可以继续聊天和使用获准的文件工具。

### 组合与升级

首次有效发送在 `workspace_root` 下创建专用子目录。未设置时使用 Subject 数据目录同级的 `workspace/`。根目录受保护或目录身份变更会停用文件访问。已有私聊沿用原身份，保留手工设置和管理员拒绝。个人空间的 Workspace 库升级到 v6，已有 v5 对话沿用助手文件。回退应用前须从升级前的备份恢复配套数据库。请单独保存文件目录。

要启用本机选择，先将 Observer 后端和桌面壳升级到修订 10 和 7，使用 0.3.0-alpha.3 或更新的 Tauri 宿主，再在组合的 `[settings.observer]` 中设置 `desktop_directory_pickers = ["subject"]`。保留普通 Web 入口时无须新增桌面专用声明。若已有 `desktop_applications.subject` 声明，还要把 `directoryPicker` 加入可选能力。只有获得许可的根视图会显示原生按钮，选择路径后仍需确认本对话的读写权限。

完整组合通过 `POST /api/subject/project/personal-chat-model` 查询所选端点的推理能力和本会话的档位，需授予 Observer `personal_chat_model`。该查询不创建助手或分支。私聊发送的 `reasoning_effort` 支持 `low`、`medium`、`high`、`max` 和 `default`，缺省时同一模型沿用分支配置。更改已有覆盖时，`expected_reasoning_effort` 应为原档位。服务核对模型能力和分支版本，配置与消息共用原会话地址。旧组合没有查询入口时仍可发送普通消息。Core 修订 33 之前的版本无法读取含 `max` 的配置快照，降级时请配套恢复升级前的停机备份。

私聊首次添加附件时调用 `POST /api/subject/project/personal-chat-draft`。完整组合向 Observer 授予 `personal_chat_draft` 以及 Room 已有的 `room_attachment_reserve`、`room_attachment_begin`、`room_attachment_append`、`room_attachment_finish`、`room_attachment_abort` 和 `room_attachment_read`。保留原有模型侧附件读取授权。缺少该组发布动作时私聊隐藏「+」，仍可发送文字。发送只带当前对话的 `attachment_ids`，重试保留原次序。

私聊目录查询和切换通过 `POST /api/subject/project/personal-chat-workspaces` 与 `POST /api/subject/project/personal-chat-switch` 发布。完整组合需要给 Observer 同时增加 `personal_chat_workspaces` 和 `personal_chat_switch`。已有对话发送时携带 `workspace_revision`，缺省仅与从未切换的工作区兼容。首次发送可带上经用户确认的 `directory`。客户端不能指定分支、Agent 或项目地址。

分组界面与项目服务需配套更新。查询可带 `chat_ids` 批量读取最多 30 段已投递私聊的归属，`after` 从 0 开始分页读取登记项。切换接口带 `register=true`、`chat_id=null` 和 `expected_revision` 时只登记新会话默认值，不改已有分支。个人空间的 Workspace 库按需创建 `personal_folders` 表。登记不创建目录或挂载，首次发送时按 `directory.preset_revision` 核对登记版本、目录身份与权限，再单独建立分支授权。

发布 `POST /api/subject/project/personal-chat-files` 需要给 Observer 增加 `personal_chat_files`，同时允许挂载、读写工作区配置、成员查询与更新、Room 人工答复。使用 `ghrah.fs@0.4.0` 的目录列表、文件搜索、读取和写入。获得完整文件和人工答复能力后，支持隔离的主机默认装配 `ghrah.shell@0.2.0`。项目应用服务和界面需配套升级。工作区库用 `workspace_shell_requests` 记录新版命令可用的投递，保留旧版 `shell_requests`。已有个人助手在原会话空闲后随下次发送切换默认命令绑定。已移除、撤权或自定义的绑定不自动替换。手动固定 `0.1.0` 的项目仍按旧版逐次审批，需在成员中换用 `0.2.0` 才启用按范围执行。旧文件回执不授予命令权限，Skill 加载不授予脚本执行权限。

在私聊右上角打开「技能」，按名称或用途搜索，选择「启用」或「停用」。设置适用于小九的所有私聊。首次打开可以先准备助手，不创建对话、不调用模型。启用从下一次发送起可用，停用会拒绝后续读取，已返回的文字仍在历史中。含多项技能时可以整组启停。同一组的普通工具、MCP、脚本及文件权限不会随之开放。

完整组合为 Observer 同时发布 `personal_chat_skills` 与 `personal_chat_skill_set`，保留 `project_agent_ability_list` 和 `project_agent_ability_update_members`，允许 Subject 通过 `catalog_groups`、`catalog_list` 读取 Core 目录。私聊列表的 `skills_enabled` 控制入口，无需工作区。旧组合未提供这些动作时仍可聊天。

首次打开「技能」或发送私聊时通过 `project_agent_ability_list` 和 `project_agent_ability_update_members` 装配 `ghrah.skill@0.1.0` 的 `search_skills`、`load_skill`。无需发布文件入口或建立工作区。装配回执仅用于避免重复添加，技能可用性由 Core 成员授权与可用状态决定。旧工作区中遗留的技能标志不再读写。

[会议行动清单](src/ghrah_subject/personal_abilities/ability.yaml)随服务 wheel 交付。组合需为 Subject 到 Core 能力目录开放 `import_begin`、`import_append`、`import_finish`、`import_abort`，供服务导入固定的 `jiuxia.office@0.1.0`，随后按导入前的成员修订授予 `meeting-notes` 按需读取权限。新助手的模型请求不预置正文。已有成员保留常驻、按需、撤权或换版决定。撤权或移除后，后续发送不会重新添加已装配的成员。缺少导入授权或同版本内容冲突时，会议技能不可用，文件工具可以独立工作。

[技能验收](tests/test_personal_skill_settings.py)默认用本机 HTTP 夹具验证开关和交付。可另设 `GHRAH_SKILL_TEST_PORT` 与 `GHRAH_SKILL_TEST_MODEL`，运行其中的 `test_local_model_chooses_skill`。它通过 `127.0.0.1` 调用指定端口的免认证 Chat Completions 测试模型，只发送临时助手与模拟会议材料，不预选工具。通过需先搜到会议技能、读取正文和清单，并在最终答复中填写表头、相对日期和缺失负责人。未设置时跳过真实模型实测。

[完整服务声明](services/subject.toml)的 `observer.abilities` 发布 `POST /api/subject/project/personal-chat-list` 与 `POST /api/subject/project/personal-chat-send`。保留旧式授权清单的组合还要为 Observer 授予 `personal_chat_list` 和 `personal_chat_send`，并保留模板、受管 Agent、分支、成员、聊天、Room 更新与归档恢复、轮次控制动作。基础项目组合不发布私聊。快捷入口复用现有的导航、实例设置和 `connections` 插槽，沿用 AgentConf Client 的连接权限。缺少构件时仍可使用已配置的模型。首次打开结构匹配的 v15 主库会在同目录生成 `project.sqlite3.v15-*.bak`，随后事务升级到 v16。已有同名项目和模板不会被认作默认助手资源。

## 离线构建

在 Linux x86_64 准备 Python 3.15.2、uv、Node 26、pnpm 12、mei、MXC 1.3.0 的 `lxc-exec` 和 Bubblewrap。将 `python3.15`、`mei` 和 `lxc-exec` 加入 PATH。预热 [Python 构建依赖](uv-build-constraints.txt)和 [Web 锁](web/pnpm-lock.yaml)对应的离线缓存。在本目录从干净检出运行以下命令，输出目录须尚未创建。

```sh
mei recipe build . --target linux-x86_64 --out dist/service
mei recipe build web --target linux-x86_64 --out dist/web
```

[服务配方](ghrah/recipe.toml)可单独运行，无需 Node。[Web 配方](web/ghrah/recipe.toml)可单独运行，无需安装服务。构建时用独立的宿主类型归档，共享运行中的 Observer 提供的 Vue。依赖目录和项目之间保留两级路径，避免 esbuild 写入的模块注释改变已有归档。

正式交付使用 [deliver.py](tools/deliver.py)。前四个参数是上游制品目录，内容和摘要见[输入清单](tools/inputs.json)。`KERNEL` 指向 Kernel 修订 5 的交付目录。脚本按摘要区分同名 wheel。`WHEELS` 是[运行依赖锁](tools/runtime-linux-x86_64.txt)对应的本地 wheel 目录。Observer 参数指向发布客户端 0.1.0 和宿主类型 0.4.0 的联合交付目录。

```sh
python3.15 -I -B tools/deliver.py --kernel "$KERNEL" --manager "$MANAGER" \
  --core "$CORE" --observer "$OBSERVER_SDK" --wheelhouse "$WHEELS" --out dist/release
(cd dist/release && sha256sum -c SHA256SUMS)
```

试构建须显式使用 `--development`。交付脚本验证干净环境中的安装、七组旧输入、Core 公开 API、无界面导入和客户端登记。交付目录包含两个系统包、服务 wheel、Core 导入清单、运行锁、来源记录和校验清单。

跨平台封装使用同一提交的正式 Linux 交付目录。用装有对应目标 mei 的 Python 3.15 运行 `python3.15 -B tools/stage_portable.py --source dist/release --target windows-x86_64 --out dist/windows-x86_64`。Apple Silicon 改用支持 `darwin-arm64` 的 mei 和对应目标、输出目录。脚本核对包声明、通用 wheel、能力定义和前端文件。每个目录包含两个系统包和 SHA-256 清单。原生执行器另行验证，macOS 未提供命令隔离时保持禁用。

## 包、服务与写入权

| 包或入口 | 版本或职责 | 依赖及边界 |
| --- | --- | --- |
| ghrah-subject | 0.3.0-alpha.0 修订 41，wheel 0.3.0a0 | 依赖 Core 0.3.0-alpha.0 最低修订 34、Kernel 0.1.0-alpha.0 最低修订 4。联验组合使用管理器修订 14 |
| subject-project-web | 0.3.0-alpha.0 修订 41，导出 `subject` 和[入口图标](web/src/icons/manifest.json) | Agent 五页签工作台、分支管理、文件权限设置、私聊与 Room 的实时正文预览、附件、模型菜单、工作区状态栏和本机目录选择。图标联验使用 Observer 后端修订 14 和壳修订 26 |
| [subject](services/subject.toml) | 项目、Room 目录和成员、模板、Agent 关联、工作区挂载 | 独占 `project.sqlite3` 及各项目的 `.ghrah-workspaces.sqlite3`。Core 管理执行和消息事实，Init 管理运行意图 |
| [project-agent-runtime](services/project-agent-runtime.toml) | `ghrah_subject.agent_runtime.project_worker` | 由管理器启动的工作进程模板，使用组合显式提供的模型配置 |
| [subject-navigation](services/subject-navigation.toml)、[subject-instance-settings](services/subject-instance-settings.toml)、[subject-settings](services/subject-settings.toml)、[subject-agent-templates](services/subject-agent-templates.toml)、[subject-agent-manager](services/subject-agent-manager.toml) | 导航、实例、设置、模板和 Agent 管理页面 | 使用 `ghrah_subject.navigation_nodes` 登记。保留既有层级和路由授权 |
| [workspace-abilities](src/ghrah_subject/ability_packages/host.toml) | Workspace 文件系统和 Shell 的六份能力定义 | 由 Core 加载。实际可访问路径仍由项目挂载和逐项授权决定 |

## 核对能力版本和授权

在模板中为每个能力包选择一个版本。切换前可以逐项核对同名同类的保留项、移除项和未选中的新增项。模板只决定新建 Agent 时可选的范围。更新模板不会替换已有实例的授权。

要为已有 Agent 换版，在“能力管理”中选择目标版本，核对原来的授权、草稿和实际工具名。选择“取消，保留原版本”不会写入。新增成员默认未授权。旧实例有多个版本时，逐项操作保留其他引用。整包切换会统一到目标版本，同名成员有多个来源时以目标版已有记录为准，否则不推断授权。旧分支上的精确引用不会自动改用新版。

其他窗口已经修改授权或工具名时，页面保留草稿并显示最新状态。关闭草稿，按最新状态重新选择。管理员已拒绝的成员需要管理员重新授权。旧客户端缺少成员修订时不能保存，请配套升级 Core 和两个管理界面。

## 为 Agent 设置文件权限

新模板可选 [ghrah.fs 0.4.0](src/ghrah_subject/ability_packages/fs/0.4.0/ability.yaml)，按需授予列目录、分页读取、分页搜索和写入。旧模板和已授予的旧版本继续使用原有引用。切换版本后，请重新开始分页和申请写入。

在 Agent 的“能力管理”中打开“工作区与文件权限”。选择“启用快捷设置”，勾选项目工作区，指定默认工作目录，核对区内外的权限后保存。预选档位允许工作区内读写、区外只读。也可以选择仅工作区内只读、内外只读或完全文件系统访问。区外包含未选中的本机目录，可能涉及个人资料。移出列表后按区外规则处理。如需禁止访问，请将该项设为禁止。

文件工具授权、权限档位、逐项限制和挂载上限共同决定访问范围。固定排除路径、文件系统与账号权限始终生效。文件工具跳过链接、特殊文件和无法确认所有路径均获授权的多硬链接文件。写入仍须满足目标挂载的创建或审批规则。修改权限后立即重新核验，默认目录在下次运行绑定时生效。项目 Shell 继续使用单独的显式路径授权。默认助手的私聊命令使用当前投递对应的目录和本次批准的临时目录，不写入 Agent 的全局命令授权。

Windows 支持本机固定盘和可移动盘上的目录枚举、读取、搜索和受管写入。路径可相对工作目录，也可使用带盘符的绝对路径。区外授权覆盖本机磁盘，仍会排除禁止访问的目录。网络共享、设备路径、短名别名、备用数据流和重解析点（含目录联接）不可用。文件工具可在未配置 PowerShell 时独立使用。

### Windows PowerShell 7 兼容预览

只在可信项目上启用。该选择对整个 Subject 实例生效，仍须有相应的 Agent 和工作区授权。使用 MXC 1.3.0 ProcessContainer、独立非输入桌面、禁网和私有临时目录。**兼容模式保留 Win32k，可能取得输入桌面读取句柄，宿主已有 ACL 也可能提供额外文件访问权。命令输出会进入模型上下文。** 不保证完整的桌面隐私隔离。启用期间助手的文件状态栏会提示兼容模式。

服务和 Web 使用同一修订。Windows 原生构建分别对服务与 web 配方指定 `--target windows-x86_64`。另用锁定的 [Rust 工程](native/mxc-prototype/Cargo.toml)构建独立启动器。通用 Python wheel 不含原生执行器。PowerShell 7 由主机预装在 `C:\Program Files\PowerShell\7\pwsh.exe`。启动器和配置由本地维护者放入受保护的实例数据目录。工作区、模型和工具参数均不能选择解释器或启动器。

```powershell
cargo build --locked --release --manifest-path native/mxc-prototype/Cargo.toml --example workspace
```

使用已核验的启动器及来自可信交付清单的 SHA-256。停机后从源仓执行下面的启用命令，`$SubjectData` 是包含 `project.sqlite3` 的 Subject 数据目录。使用预览包时，从解压目录执行，启动器位于归档根目录。脚本仅复制启动器并记录选择及两个程序的摘要。命令失败不会切换到无隔离执行。

```powershell
python -I -B tools/windows_shell.py --data-dir $SubjectData --enable $Helper --sha256 $HelperSha256 --accept-compat-risk
```

重启后可请小九执行 `Get-Location` 并核实回执后端为 `mxc-windows-pwsh-compat`。新版本工具按工作区权限直接执行，临时扩权仍需单独批准。PowerShell 或启动器更新后须重新核对并配置。需要停用时在停机状态运行下列命令，再重启服务。已有授权不会自动改在其他后端执行。

```powershell
python -I -B tools/windows_shell.py --data-dir $SubjectData --disable
```

在安装了服务 wheel、测试依赖和上游组件的 Windows 验收环境中，将 `GHRAH_TEST_MXC_DIR` 设为已显式启用的验收实例数据目录，运行 `python -I -B -m pytest -q -rs -o asyncio_mode=auto tests/test_windows_shell.py tests/test_workspace_windows.py`。测试使用单独的临时数据库、合成工作区和额外只读目录。真实 PowerShell 用例跳过时不视为通过。

## 配置与旧实例验收

只有 subject 通过[启动声明](launch-defaults-v1.toml)申请六个旧环境键。管理器传入已准入键及装配目录。应用解释数据库、项目根模板、托管 Workspace 根、能力安装根、模型库和日志级别。清单与环境指向不同值时拒绝启动。实例设置页只展示当前入口有依据的路径和保护范围。

自定义模型库需要在组合中显式提供给 Subject、项目工作进程、Core 和 Agentconf Client。参见[非默认模型库投影样本](tests/fixtures/model-projections.toml)。能力安装根也须给 Subject 和 Core 分别投影。只设置 Subject 环境变量不能改变其他服务的配置。

用可信的旧版和候选版测试安装代验收。两者均须包含 Observer、应用和管理器，且约定端口可用。使用新的输出目录，程序会创建匿名数据并顺序运行旧版、候选版、旧版。测试不会接管已有用户目录。

```sh
python3.15 -I -B tools/check_instance.py "$OLD_GENERATION" "$NEW_GENERATION" --out dist/replay
```

对采用模型投影样本的组合加 `--custom-agentconf`，另选输出目录。核对 `observed.json` 中的对象标识、目录、请求和表摘要。项目库版本为 16。回退到修订 8 前须先停服，另存新版数据，并从升级前的快照恢复旧库。快照不含升级后的写入。禁止两个服务同时写入同一数据根。程序回退须恢复配套管理器、应用与 Observer 组合并保留数据和配置。

**首次保存快捷设置前备份项目数据。** 已有实例继续保留原先的路径限制。首次保存新策略时，该项目的工作区库从版本 3 升到 4。旧程序无法读取新库。启用后如需退回旧程序，停机并恢复启用前的配套备份，另行保留之后的业务变更。上述旧实例重放只覆盖未启用快捷设置的回退。

通过[安装后的 Room 文件任务](tools/check_workspace.py)验证默认组合。用候选安装目录内的 Python 启动，测试自行建立临时项目和本机模型。模板从默认候选 `ghrah.core@0.6.0` 显式选择 `conversation` 和 `execute_tool`，所有文件工具来自 `ghrah.fs@0.4.0`。测试覆盖四档权限、跨工作区分页、转调写入的审批拒绝和批准、直接写入和撤销写入成员。随后核对错误版本撤权、过期提交、换版预览、实际工具名和重启后授权。两类冲突都须返回 HTTP 409，并保留具体错误码和执行效果。

```sh
"$NEW_GENERATION/env/.venv/bin/python" -B tools/check_workspace.py "$NEW_GENERATION"
```

## 许可与署名

本仓项目源码采用 [Apache-2.0](LICENSE)。[REUSE.toml](REUSE.toml) 沿用原仓的版权声明，文件头和相邻 `.license` 文件中的明确标注优先。外部依赖和随附材料各自保留上游许可。

迁仓时的 Git 作者署名包括 chenxya（另有同邮箱署名 ChenXYA）、AndrewY、dev、dengdeng1121、gcw_Nw1A9fs8、pen-duo、xiaoke。完整贡献记录见 `git log`。此处按历史记录致谢，版权归各自权利人所有。

仓内的 [Observer 宿主类型归档](web/src/vendor/ghrah-observer-web-0.4.0.tgz)保留上游 Apache-2.0 许可，版本和摘要见[输入清单](tools/inputs.json)。

小九的应用图标为原创。桌面图标和私聊头像共用[梅花领巾版](web/src/icons/project.svg)，[欢迎插画](web/src/personal-greeting.svg)随界面离线交付。[蓝紫版](web/icon-archive/xiaojiu-indigo.svg)和[朱红纹版](web/icon-archive/xiaojiu-vermilion.svg)仅留在源码仓，不随包交付。

Room 入口采用 [Fluent UI System Color Icons](https://github.com/microsoft/fluentui-system-icons)。[图标清单与 MIT 许可](web/src/icons/Fluent-MIT.txt)位于包内的 `icons/` 目录。
