# 管理员后台审查索引

表中编号或名称指向 `frontend/e2e/<名称>.spec.ts`。列出的入口、操作和检查点用来定位覆盖，实际运行结果按各组日志及同轮 `checks.json` 核对。班级、课节和测验的完整发布链见 [classes.md](classes.md)。账号、通知和工单在此列出涉及管理员协作的部分。当前系统由管理员承担平台内容维护和反馈审核，平台 AI 提示语通过 AI 设置发布。

## 桌面业务路径

| 编号 | 前置条件与入口 | 操作、分支与最终检查 | 对应用例 |
| --- | --- | --- | --- |
| AD01 | 访客、学生、管理员分别访问 `/admin` 及深层地址 | 未登录引导登录，禁止越权，管理员恢复目标路由。桌面侧栏展开、折叠、键盘操作及导航返回，检查自身资料与通知 | 02-auth-and-access、03-admin、09-preferences、10-desktop、13-entry-and-recovery、32-desktop-returns、workspaces |
| AD02 | 管理员 → `/admin/dashboard` | 草稿班、待审 AI 报告、待办工单显示数量及各两条预览。通过单项或查看全部转到正确对象或状态筛选。删除草稿与处理反馈后返回核对待办，学生打开回复通知 | 03-admin、15-admin-handoffs、35-admin-transitions、library-courses |
| AD03 | 管理员 → `/admin/analytics` | 切换 7 天与 30 天，平台日期、账号、学习和内容统计。月视图读取失败时保留周视图和原导出，重试、刷新，逐日核对 CSV 与返回值，用户总量核对未注销账号 | 03-admin、08-workflows、15-admin-handoffs、35-admin-transitions |
| AD04 | 管理员 → `/admin/users`，或从工单打开用户 | 关键词、角色、状态、无结果、清除、分页与详情。自身不可停用。另一标签提交过时原因被拒，停用后原会话失效，恢复后登录回目标页。两次操作都丢失回执时核对审计各一次和通知 | 03-admin、08-workflows、15-admin-handoffs、22-desktop-journeys、35-admin-transitions、business-volume |
| AD05 | 管理员 → Users → 邀请，收件人访问邮件链接 | 发送暂停、取消表单、无效地址、重发、旧链接失效、过期续发、并发冲突、取消丢包及撤销。新用户设名和密码后首次登录。第二位管理员发出邀请，原管理员重发其中一份并停用第二位，核对链接归属，恢复账号后已作废链接仍失效 | 02-auth-and-access、mail、mail-lifecycle |
| AD06 | 管理员 → `/admin/audit-log`，或从用户与设置跳转 | 按操作者、动作、日期及对象检索，清除、分页、保留筛选查页外事件、详情失败重试、回到业务对象。下载失败后重试，核对导出最近 5,000 条范围及敏感字段 | 08-workflows、15-admin-handoffs、22-desktop-journeys、35-admin-transitions、business-volume |
| AD07 | 管理员 → `/admin/content/learning-path` → 单元 | 级别与单元详情，撤下确认、取消、恢复发布和焦点返回。学生原计划、跨级检查点、整条路径不可用及恢复后下一课 | 03-admin、11-hints-and-publication、27-corrections、28-continuity、business-workflows |
| AD08 | 同页 → 定级题库，学生进入定级测试 | 中文检索、状态筛选、草稿与发布、撤销、放弃和刷新。听力缺朗读文本、重复答案、移除正确项、过时编辑和旧页发布被拒。丢失发布响应后读回状态与正确选项。六选项试题经学生定级进入计划及首课，题库不足时补发重试 | 03-admin、05-student-setup、11-hints-and-publication、25-admin-recovery、29-remaining-controls、35-admin-transitions、business-workflows、business-transitions |
| AD09 | 管理员 → `/admin/content/practice` | 类型、状态、搜索、空结果、清除、翻页、详情与筛选外草稿。切换类型和退出编辑时保护更改。翻卡、听力、拼音、拖放、配对、描写逐类编写与学生完成，核对人数和重复完成奖励 | 03-admin、09-concurrent-editors、16-library、17-authoring、25-admin-recovery、26-conditional-states、business-practice、business-transitions |
| AD10 | 管理员 → 练习详情，学生 → 通知及练习 | 归档、撤销、恢复、再次撤销、恢复响应丢失、读回历史。学生不可见草稿，发布后只出现一份，翻卡完成后后台显示一位学生。撤回与再发布同步修订队列和通知 | 08-workflows、35-admin-transitions、business-notices、business-library、business-workflows |
| AD11 | 学生提交反馈 → 管理员 `/admin/ai` | 查看原文、原因及快照，校验审核说明，处理待办，重复或过时提交保留可复制的本地说明。学生从通知回到本人报告查看回复，切换账号后核对书签归属及恢复入口 | 03-admin、29-remaining-controls、35-admin-transitions、business-practice、provider、workspaces |
| AD12 | 管理员 → `/admin/ai/usage` | 按角色、功能、结果筛选，失败原因、空结果、清空、翻页、刷新。核对日志与下载，最新 10,000 条上限及隐私字段 | 08-workflows、22-desktop-journeys、business-volume |
| AD13 | 管理员 → `/admin/ai/settings` | AI 提示语、安全开关、各 HSK 等级的提示延迟和次数分别保存。回执丢失后再保存、取消离开、版本冲突和审计读取重试。访客说明页、学生助手与抽屉显示一致，学习端读取新规则 | 09-preferences、25-admin-recovery、35-admin-transitions、business-practice、provider |
| AD14 | 管理员 → `/admin/ai/providers` | 默认、自定义与停用，文本与图像配置、测试及批量应用。校验语音标识、AppId 长度和密钥显隐，重新加载后保留掩码。处理保存丢包、版本冲突与重新加载。外部请求通过隔离开关或本地服务处理 | 03-admin、09-concurrent-editors、12-class-contract、35-admin-transitions、provider、voice |

## 服务与持久化核查

- 概览和统计走 `AdminOverviewService`。注册、学习与测验按平台日计入区间，用户统计排除已注销账号。内容和 AI 请求按当前累计值展示。前两条工单由 `SupportService` 按等待时间返回。
- 用户、邀请、审计分别走 `AdminUserService`、`AdminInviteService`、`AuditLogQueryService`。核对 `users`、`admin_invites`、`operation_receipts`、`audit_logs`。链接有效期 7 天，过期后 30 天内仍可从待办列表续发。
- 路径和题库由 `LearningPathAdminService` 维护，重点核对 `learn_units`、`level_check_questions`、`level_check_options`。练习库由 `PracticeLibraryService` 维护，结合 `flashcards` 等各类型内容表、`practice_answers` 与学生端结果检查。
- AI 设置涉及 `PlatformSettingsService`、`HintPolicyService`、`AiProviderSettingsService` 和 `system_settings`、`ai_feature_configs`。反馈与调用记录由 `AiResponseReportService`、`AiLogService` 管理，对应 `ai_response_reports`、`ai_usage_logs`。

## 修复及定向运行

1. 过期邀请续发时，旧页面未传入原发送时间。两个标签同时续发会使第一份新链接失效。前端现在携带原发送时间及续发意图，服务端在行锁下核对版本、过期状态和取消状态，区分首次邀请与续发的操作回执。旧标签收到 409 后显示最新邀请。浏览器验证第一份新链接经过取消、撤销仍有效。
2. AI 开关、提示规则和服务来源写入成功但浏览器未收到结果时，改回初始值会使保存按钮禁用，页面与实际配置分离。现在将结果未确认的表单保留为待保存状态，继续触发离开保护。保存确认或读取服务器新版本后解除，版本冲突仍须按现有流程处理。浏览器同时核对页面、设置值与刷新后的结果。

本次定向运行记录位于 `audit/verification/`，与整套回归有交集，不重复计数。

| 日志 | 结果 |
| --- | --- |
| `admin1/mail.log` | 14/14 通过，含过期邀请重复续发与撤销，53 条 SQL 检查无违规 |
| `mapLinks/links.log` | 11/11 通过，含多管理员停用和重发归属，53 条 SQL 检查无违规 |
| `admin2/targeted.log` | 首次编写时 4/5 通过。提示语丢包后用例错误地等待自动恢复，调整为检查未确认提示和草稿，再由用户重试 |
| `mapAdmin/targeted.log` | 32/32 通过，含 03、09-concurrent-editors、09-preferences、15、25、35 前六项，53 条 SQL 检查无违规 |
| `mapNav/targeted.log` | 16/16 通过，53 条 SQL 检查无违规。其中第 6 至 13 项为 `35-admin-transitions` 全部 8 项。最后两项验证仪表盘打开指定草稿和报告、处理后工作项消失及学生收到回复，以及语音服务配置的输入边界、密钥遮蔽和切换来源后的持久化 |

定向 Vitest 的管理用户与接口 74 条、AI 设置与规则及提供方 80 条均通过。

## 权限判定与验证范围

按 `SecurityConfig.java` 的 HTTP 方法和路径白名单、角色规则及登录兜底，逐一核对 206 个控制器映射。覆盖表的 `guard` 列记录 Spring Security 入口规则。公开 16 项、任意已登录角色 18 项、学生 85 项、管理员 87 项。具体业务还需核对以下条件。

- `POST /api/v1/users/me/delete` 需登录并确认本人邮箱。`AccountDeletionService` 拒绝管理员，双角色账号以管理员为主角色，均返回 400。浏览器验证了学生注销、管理员和双角色账号不显示注销按钮。
- `PUT /api/v1/users/me/notification-preferences` 需登录。`AccountService` 只为主角色管理员写入 `reviewQueues`，学生提交此字段会被忽略。`GET /api/v1/users/me/nav-counts` 按所持角色返回错题、待审报告及工单计数。
- `POST /api/v1/auth/refresh` 允许无访问令牌的请求进入，但仍核对刷新 Cookie 和浏览器来源。重置密码、确认邮箱和接受邀请还须通过对应链接令牌校验。

`workspaces` 在浏览器中验证访客和错误角色访问受限页面、双角色切换、不同学生之间的答卷和工单书签隔离。`02-auth-and-access` 另有四个 GET 接口的角色测试，直接调用 API。`WorkspaceAccessIntegrationTests` 遍历 Spring MVC 映射，按上述清单覆盖 190 个需登录操作的 401 和 172 个限角色操作的 403，属于 MockMvc 证据。该矩阵只验证请求能否进入控制器，资源归属和业务条件须单独核对。

`workspaces.spec.ts` 末项另检查 AI 报告的书签。原学生从通知打开管理员回复，在同一浏览器退出并注册第二位学生。复用原链接和重试都须返回 404，不应出现任何原报告内容。从 All reports 返回本人空列表并刷新，切回原学生后该链接须返回 200，能够读到原回复并返回本人列表。该项运行结果见最终 `roles` 组的 `a shared report bookmark` 用例。

## 证据边界

隔离邮箱和本地模型、语音服务用于检查交付与调用流程，未接入生产邮箱或第三方真实凭据。邀请过期通过测试库调整到期时间，超量导出预置大量记录。超时与失败场景用 Playwright 中断请求或丢弃已处理响应。`12-class-contract` 中的接口操作及 `26-conditional-states` 等构造的响应只说明对应接口或页面行为。表内映射不单独证明所有分支已通过。
