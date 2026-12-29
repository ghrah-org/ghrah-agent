# Agent 管理页 Demo 数据接口核对

- 日期：2026-12-29
- 范围：`agent-management-demo.html` 的页面结构、展示字段、交互产生的数据需求。
- 依据：项目前端、`project-agent-*` 路由与对应 Core/Subject 实现的只读源码核对；未调用运行中实例，未修改生产代码。

## 一、结论

**本次重构不需要新增后端接口，也不需要改数据表。** 当前接口已经能支撑生产页面的真实能力：Agent 目录与详情、启停与配置、Token 用量、分支目录与 ActionChain、分支配置与压缩、能力成员池与授权、Workspace 与文件权限、归档与删除。

但需要区分两件事：

1. **业务页面需要的数据，现有接口已有。** 因此应继续以生产页面的客户端类型、查询和写操作为准，只调整页签分组和布局。
2. **Demo 里的每个静态值并不能和接口一一对应。** Demo 是纯内存演示页，含少量虚构字段、简化枚举、写死文案和旧版路径授权模型。若把 Demo 的本地数据模型原样当作接口契约，就会得出“需要后端改接口”的错误结论；正确做法是修 Demo/接入层，使用真实生产模型。

按影响排序：

- **权限页不是接字段的问题，而是状态模型不一致。** Demo 的“任意绝对路径 + 只读/读写列表”不是当前 Workspace 授权模型，必须按现有 `workspace-agent-get/configure`、`file_policy` 和文件工具授权重画；后端无需为此增加接口。
- **概览的“当前分支”和 Token 按天趋势没有直接字段。** `executing_branch_id` 只表示正在执行的轮次；概览常显“当前分支”应删除或改为执行态字段。按天趋势在现有 `project-agent-usage` 汇总里没有；当前已对齐的概览只展示汇总，不受影响。
- **ActionChain、能力版本/授权、分支配置等需要使用真实字段和真实写语义。** 现有接口齐全，Demo 的 `main/rolling`、静态步骤、固定版本、`invocation` 等只是展示样例。

## 二、按页签核对

### 1. 概览

| 页面数据/操作 | 结论 | 现有来源与说明 |
|---|---|---|
| 左栏目录、搜索、归档状态筛选 | 已有 | `project-agent-list` 支持 `query`、`archive_state`、`phase`、`include_archived`、`include_runtime`、游标分页（`ghrah-agent/src/ghrah_subject/project_agents.py:155-196`）。搜索字段是 name/description/agent_id；阶段与归档是独立维度（`agent-directory.ts:13-43`）。 |
| 名称、描述、状态、Agent ID、更新展示名称/说明 | 已有 | `project-agent-get` 返回记录、Core 配置、运行态、Workspace（`project_agents.py:213-269`）；保存用 `project-agent-update`（`agent-panel.ts:345-355`）。 |
| 运行态、期望状态、忙碌/等待原因、执行槽 | 已有 | `project-agent-get` 的 `core` 与 `runtime`：phase、desired_state、busy、occupied_slots/turn_slots、wait_reason、active_turns 等（`project_agents.py:225-268`；生产见 `agent-panel.ts:289-345`）。`phase` 是 `disabled/ready/failed/starting/stopping/unavailable`，归档是独立的 `archived`；Demo 的 `blocked/权限受限` 不是真实 phase（`project_agents.py:53`）。 |
| 并发配置（configured/effective/default/max slots、revision） | 已有 | `core.execution_policy`；`project-agent-execution-configure` 保存（`agent-panel.ts:364-391`）。Demo 写死的 2/2/4 必须由字段计算，不能当默认值。 |
| 模型端点、系统提示词、Agent 默认配置 | 已有 | 在 `core` 中；保存用 `project-agent-configure`（`project_agents.py:291-317`、`agent-panel.ts:62-107`）。端点候选取 `agent-templates/endpoints`（`template-client.ts:361-362`）。Demo 目前把模型显示名当端点值，接入时改用端点名单和模型选项。 |
| 模板、模板修订 | 部分需二次读取 | 记录中有 `template_id`、`template_revision`；**没有模板标题**。标题用 `agent-templates/get` 读取（`template-client.ts:296-307`）。如果不接受额外请求，才需要讨论在列表/详情聚合标题；这不是重构必需的新数据。 |
| Agent 级“当前分支” | 无此概念 | 只有执行中的 `runtime.executing_branch_id`（`project_agents.py:257`），且仅实例状态匹配时非空；无轮次时为空。默认分支属于 Room（见分支页）。概览不应常显一个伪 `activeBranchId`。 |
| Token 用量汇总、五指标、时段、Room | 已有 | `project-agent-usage` 回执 `totals/models/models_truncated/rooms/rooms_truncated`（`project_agents.py:271-289`）；前端类型和 Null/总计口径见 `agent-usage.ts:5-33,83-97`。`calls` 是回执次数，`measured_calls` 是已计量次数；任一输入/输出为 null 时合计不计算。支持 `24h/7d/all` 和 `room_id`。 |
| Token 按天序列、对话/压缩拆分 | 汇总接口不提供 | `project-agent-usage` 只有 totals 和按 endpoint/model 的汇总，没有按天数组或 purpose 拆分。当前版概览只展示汇总，故不需要接口变更；若以后要重做趋势图/用量分项，才需要新的聚合读面。 |
| 启停、归档/恢复、永久删除 | 已有 | `project-agent-start/stop`、`project-agent-archive`、`project-agent-delete`；按钮受 `project` 能力标志与 `revision` 约束（`agent-panel.ts:282-343`）。Demo 的“归档后仍可直接永久删除”与生产不同：生产页面只对未归档 Agent 提供删除入口；归档时不能假定 API 自动停止 ActionChain。 |

概览结论：信息区、配置区、用量汇总均可由现有接口的 `get` + `usage` + 模板端点/选项补齐，无新业务数据。Demo 的 `activeBranchId`、按天 `days`、`runtime` 简化字段需要在接入时缩小或重映射。

### 2. 分支

| 页面数据/操作 | 结论 | 现有来源与说明 |
|---|---|---|
| 分支目录、选择器、分支名、main、归档、头节点、Room 投递 | 已有 | `project-agent-branch-directory` 返回 `branch_id/name/head_node_id/archived/is_main` 与 `room_deliveries[]`；Room 字段有 `roomId/name/archived/revision/active/defaultBranchId`（`agent-manager-client.ts:398-425,516-524`）。没有 Agent 级 `activeBranchId`；当前查看的分支只是 UI 本地选择。 |
| 分支的模型、提示词 | 已有，但不在目录项上 | 用 `project-agent-branch-configuration` 读取分支配置快照（`model_endpoint/system_prompt/model_options/abilities/bindings/tool_mode/...`），写入用 `project-agent-branch-configure`（`agent-manager-client.ts:344-388,390-514`）。目录项没有 model/prompt/updated；更新时间取 `received_at` 或 `activity_at`。 |
| 新建分支 | 已有，但请求字段要按真实契约 | `project-agent-branch-create` 只接收 `name`（网关补 `request_id`），名称最多 128 字符；不从弹窗传模型/prompt（`agent-branches.ts:416-426`）。配置另走 `branch-configure`。Demo 的模型/prompt 输入与 ≤24 限制是本地模拟。 |
| 重命名、归档分支 | 已有 | `project-agent-branch-update`；重命名需 `name + expected_name`，归档需 `archive:true`（`agent-branches.ts:317-378`）。运行中/压缩中、Room 默认分支指向等会返回错误或拒绝；Demo 未建模这些状态。 |
| Room 默认分支 | 已有，但要按 Room 维度 | 读：分支目录的 `room_deliveries[].defaultBranchId`。写：`POST /api/project-room/default-branch`，body 含 `project_id/room_id/agent_id/branch_id/expected_revision`（`ghrah-agent/src/ghrah_subject/entity/room_members.py:41-100`）。不会切 Agent main，也不改已投递轮次。 |
| ActionChain 历史、分支拓扑、节点、轮次 | 已有 | `branch-directory` + `chain-history`（分页节点，含 usage）+ `chain-topology`（lanes/forks/omissions）+ `chain-node`（详情/failure_log）+ `chain-turn`（轮次 steps/时间/usage）+ `branch-transcript`。真实节点 `kind` 为 `turn_started/model_requested/tool_requested/turn_completed/...`（`agent-manager-client.ts:44-52,390-514`），与 Demo 的视觉类别 `model/tool/turn/problem` 不同。 |
| 轮次状态、完成时间、耗时、失败 | 已有，但需计算/映射 | 轮次状态为 `pending/processing/pausing/paused/resume_queued/completed/failed/interrupted`（另有历史截断读取态 `clipped`）；没有 Demo 的 `done/running/blocked/stopped`。耗时用 `started_at/finished_at` 计算；错误看 `error_code`/`failure_log`。轮次不再提供“请求中断”等自造文案。 |
| 分支压缩状态、自动压缩、预算、用量 | 已有 | `project-agent-branch-compaction-status` 返回 `modelEndpoint/request/summary/budget/automatic/usage(dialogue,compaction)`；手动用 `project-agent-branch-compact`（`expected_head/request_id`）并轮询状态（`agent-branches.ts` / `agent-branch-compaction.ts` 现有实现）。`budget/usage` 可缺失，null 不是 0；Demo 的 85%、217904、2554 等是假数据，真实应取 status。 |
| 从历史节点分叉、轮次暂停/继续/中止 | 已有 | `project-agent-chain-fork`（可指定祖先节点，复制该点有效配置）；`project-agent-turn-pause/resume/abort`。Demo 只演示了简化轨迹；真实组件已有这些 capability 与门禁。 |

分支结论：分支页真实数据模型比 Demo 复杂，但没有核心数据缺口。接入时应使用生产的 `agent-branches.ts` / `agent-action-chain.ts` / `agent-branch-compaction.ts` / `agent-branch-configuration.ts` 的客户端数据和门槛，不要把 Demo 的 `chain.steps`、`activeBranchId`、模型/prompt 输入直接映射到接口。

### 3. 能力

| 页面数据/操作 | 结论 | 现有来源与说明 |
|---|---|---|
| 成员池列表、可见、授权、版本、说明、问题 | 已有 | `project-agent-ability-list`（`agent-manager-client.ts:507-512`）。每个成员含 `ref{package,version,member}`、`kind(operation|skill|mcp)`、`visible/bind/bindable/grantable/available/problem/admin_denied`、`bindings[]`、`versions[]`；平铺数组，按 `ref.package` 前端分组（`agent-ability-view.ts:21-79`）。 |
| 计数、搜索、全部/已授权/未授权/不可用筛选 | 可由已有字段计算 | `abilityCounts` 统计 bound/unbound/visible/attention；attention 由 `abilityProblem` 判定，不是 `!visible`；筛选/搜索是前端本地（`agent-ability-view.ts:37-61`）。真实搜索字段含 package/full member/version/description/problem/bindings。 |
| 可添加包、版本、成员列表、包标题、是否可切版本 | 已有，读取模板目录 | `template_member_options` 返回包 `title`、`versions[{key,label,recorded_version,is_latest,selectable,problem,operations,skills}]` 及成员 `description`（`template-client.ts:47-65,171-223`）。能力列表只给包名和当前 refs；标题/目标版本从候选目录取，再按 `agent-ability-pool.ts:19-33,66-88` 合成变体。 |
| 切换整包版本、移除/添加成员、移除整包 | 无单独 action，但现有接口可做 | 整表替换 `project-agent-ability-update-members`（最多 300 项，必须完整 `members + expected_revision`；省略即移除）；添加/移除/切版由前端按候选目录重建列表（`agent-ability-review.ts:59-100`、`agent-abilities.ts:28-77,114-173`）。 |
| 单成员授权/撤销、工具别名绑定/解绑 | 已有 | `project-agent-ability-grant/revoke`（带精确 ref 与 expected_revision）；`project-agent-ability-bind {ref,name}` / `unbind {name}`；`bindings` 是真实别名，Demo 的 `invocation/self` 是假字段（`agent-ability-review.ts:59-63`、`agent-abilities.ts:335-355`）。 |
| 不可用/管理员拒绝/不可授予状态 | 已有 | `abilityProblem()` 优先 `adminDenied → problem → grantable===false`（`agent-ability-view.ts:21-24`）；`available` 与 `visible` 也是独立字段。Demo 只有本地 bool，需补这些真实只读状态；涉及拒绝行时整表/单行写会被服务端拒绝。 |
| 预览、确认、修订冲突 | 已有，必须前端处理 | `expected_revision` 来自列表 `revision`；`preview:true` 走整表预览返回实际绑定名，确认后再普通保存。冲突 `REVISION_CONFLICT` 不可静默覆盖（`agent-ability-review.ts:69-120`）。Demo 点击即成功只是演示。 |
| 实例成员池的“加载更多” | 当前没有真实分页 | `project-agent-ability-list` 返回 `next_cursor`，但 Core 当前一次性返回全部成员且 `next_cursor:null`；生产自动加载完整目录，不依赖手点分页。若产品要求服务端分页/搜索才属于新增接口需求。 |

能力结论：基本能力页全部有现成数据与动作。Demo 的静态包/版本、`invocation`、授权布尔和“切换版本全员一起变”需要替换成真实的模板目录 + 成员池投影。`package description` 等非必要展示字段若真要用，可沿用现有真实 UI 的包名/标题；不构成阻塞。

### 4. 权限（需整体对齐）

Demo 当前是“自由输入绝对路径 + `read/write` 列表”的本地 CRUD，而真实接口不是这个模型：

- 真实读面：`workspace-agent-get` + `workspace-list`；字段包含 `revision/current/next_start/problem/override/read_roots/write_roots/file_policy/current_workspace_id/file_members/can_attach`（`ghrah-agent/web/src/api.ts:125-143`、`agent-workspace.ts:63-139`）。
- 新一代权限是 `file_policy.mode` 与 Workspace 挂载：`workspace_read/read_only/workspace_write/full_access`（`workspace-file-policy.ts:10-23`），目录是项目 Workspace 下拉 + 相对子路径，不是任意绝对路径；写入需要考虑文件工具授权（`agent-file-settings.ts:45-207`）。旧的 `read_roots/write_roots` 仅作为未设 `file_policy` 时的兼容路径保存。
- 保存用 `workspace-agent-configure {expected_revision, override?, file_policy?}`；旧模式才带 `read_roots/write_roots`（每类最多 8），提供乐观并发与重读（前端 `agent-workspace.ts:125-190`，保存实现 `ghrah-agent/src/ghrah_subject/workspace_runs.py:121-215`）。
- 真实页面还有 `current/next_start` 是空值时的“未绑定/未配置”、继承项目默认 Workspace、挂载已解除、Workspace 只读时写入授权不生效等状态（`agent-workspace.ts:289-331`）。

因此：**权限页无需新后端接口，但 Demo 现有“添加路径”弹窗和内存路径列表不能直接接现有接口**。重构实现时应当用生产已有的 Workspace/文件权限组件和草稿保存流程；否则页面会展示后端无法持久化的假权限模型。

### 5. 设置与新建

- 归档/恢复：`project-agent-archive {expected_revision, archived}`；永久删除：`project-agent-delete {expected_revision, confirm:true}`，仅未归档且具备写/删除权限时可用（`agent-panel.ts:282-343`）。现有接口足够，Demo 的“至少保留一个 Agent/输入名称确认”是本地规则，不是服务端限制。
- 新建 Agent：`project-agent-create` 需要 `request_id/project_id/template_id/template_revision/name/description/abilities[]`；弹窗应取模板修订和可选成员，不能只收模板名称后用固定能力自动创建（`agent-creation.ts:139-292`）。模板与成员选项均有现有接口。
- 长度校验：Demo 的 28/64/500/80 与真实上限不一致（记录名 160、描述 1600、系统提示词无同款上限、端点 256 等）。这不要求后端变化，除非产品明确要收紧。

## 三、确实是接口不提供的内容

这些只在“Demo 原样保留”的前提下才需要后端改动；从真实页面需求看，建议改 Demo/页面映射而非新增接口：

| 内容 | 现状 | 建议 |
|---|---|---|
| Agent 级常显/可保存的“当前分支” | 只有运行态的 `executing_branch_id`，Room 默认分支属于 Room | 概览删除或仅在执行时显示；分支页本地选择 + Room 维度默认 |
| Token 按天趋势、按用途拆分 | `project-agent-usage` 只返回 totals、按 endpoint/model、Room 上下文 | 当前页签不画趋势图即可；如产品要重做趋势，再立需求新增聚合接口 |
| 自由路径 `read/write` CRUD | 不是现有 Workspace 政策模型 | 改用 `file_policy` + 挂载草稿；后端无需新增 |
| 模板标题随 Agent 列表返回 | 需要 `template get` 二次读取 | 少量调用可接受则前端补读；若不能接受再讨论聚合字段 |
| 真正的实例成员池分页/服务端搜索 | 当前直接全量，`next_cursor:null`，搜索筛选在客户端 | 当前规模全量即可；新增分页可后续单独立项 |
| Demo 的工具调用名 `invocation`、包描述、时间线中的规划耗时/分析样本/权限拒绝原因等 | 接口只有 `bindings`、成员说明、真实节点字段/错误码/日志、用量汇总 | 使用真实字段或删除装饰性文案，不新增这些假字段 |

## 四、建议给实现阶段的结论

1. 本次重构继续沿用生产 `api.ts` / `agent-manager-client.ts` 的客户端类型和现有动作，**不需要新增或修改后端 action 与数据表**。
2. 页面布局按已定五页签实现即可；数据加载与写操作直接复用生产组件：概览用现有 Agent 信息/配置/用量，分支用现有分支目录、ActionChain、压缩组件，能力用现有能力工作台，权限用现有 Workspace 文件策略，设置复用现有生命周期动作。
3. 接入前清理 Demo 的伪模型：`activeBranchId`、`phase='archived'`、`chain.steps` 静态步骤、`invocation`、静态包版本/配额、自由路径 CRUD、假 Token days；不要把 Demo 交互改成真的 API 请求后再回头改后端。
4. 只需额外注意两个产品决策：是否需要 Agent 概览常显“当前分支”，以及是否需要 Token 按天/按用途趋势；两者当前都不是已有字段，默认方案是不展示或从范围中移除。
