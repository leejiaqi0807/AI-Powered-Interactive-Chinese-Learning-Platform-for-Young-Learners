# MandarinSpark 系统审查与验收记录

2026-12-16 · 桌面浏览器 · 访客、学员、管理员

## 审查结论

本次修复集中在跨页面操作、内容更新、失败重试和历史记录回查。最容易造成实际损失的情形是操作已经成功，客户端没收到响应，或者另一个页面已经修改了同一条记录。前者需要识别同一次操作，后者需要重新读取当前状态。两者共用一个“重试”按钮时，也要分别处理。

## 业务验收路径

下表列出本次审查的主要判断依据。测试名可在 `backend/src/test`、`frontend/src` 和 `frontend/e2e` 内查找。接口字段及复现命令见 [README](README.md#tests-and-checks)。

| 路径 | 需要成立的结果 | 主要验证入口 |
| --- | --- | --- |
| 从公开页面进入应用 | 首次路由资源加载失败可以在原地址重试。访客访问受限页面先登录，正确角色返回原目标。错误角色不能进入另一个角色的页面或读取对应数据 | `02-auth-and-access.spec.ts`、`SecurityLayerContractTests`、`AuthControllerIntegrationTests` |
| 注册、找回密码、改邮箱与邀请 | 邮件暂停时提前提示。已有待确认操作仍可取消，恢复检查本身不发送邮件。找回密码的反馈不暴露地址是否注册 | `EmailDeliveryDisabledTests`、`EmailConfirmationIntegrationTests`、`ForgotPasswordPage.test.ts`、`AccountSettingsPage.test.ts` |
| 账号与会话 | 停用后原会话失效，不能停用自己的管理员账号。经历停用再启用后，旧详情页也必须重新核对，避免覆盖新决定 | `AdminUsersIntegrationTests`、`UserConcurrentUpdateTests`、`RefreshTokenRotationConcurrencyTests`、`AdminUsersPage.test.ts` |
| 分级、目标、计划和首页 | 草稿替换后旧页面不能确认它。已加入课程可从本周任务返回下一课，退出、归档或完成后不再推荐该入口。已完成和无可计入课时两种状态都没有落后天数 | `LearningPlanIntegrationTests`、`LearningPlanConcurrencyTests`、`StudentPlanPage.test.ts`、`05-student-setup.spec.ts` |
| 学习路径、练习、错题和奖励 | 检查点按先修条件解锁。过期作答不清除较新的错题。分来源复习可接续到另一来源，每日复习奖励仍由两组共享 | `LearnPathIntegrationTests`、`PracticeIntegrationTests`、`MistakesAndXpIntegrationTests`、`LearningRewardsConcurrencyTests` |
| 课程发布、加入、退出和撤销 | 未发布的内容不对学员开放。旧加入请求不能在退出后恢复成员关系。再次主动加入保留进度，旧撤销操作不能删除新成员关系 | `AdminClassAuthoringIntegrationTests`、`StudentClassJourneyIntegrationTests`、`ClassProgressConcurrencyTests` |
| 课内活动、测验和回看 | 活动内容变更后须重新加载。重复确认同一次完成只计一次。测验旧页面不能覆盖、清空或丢弃新答案。重新读取原作答可直接打开已交卷结果，历史记录排除未交卷和他人数据 | `ClassQuizConcurrencyTests`、`StudentClassJourneyIntegrationTests`、`StudentQuizPage.test.ts`、`04c-student-classes.spec.ts` |
| 学员支持、访客留言和工单队列 | 邮件暂停时学员仍能收到站内回复，访客回复保留在编辑器。切换工单时草稿互相隔离。解决后撤销只适用于本次确认返回的工单版本 | `SupportIntegrationTests`、`SupportConcurrencyTests`、`AdminSupportPage.test.ts`、`03-admin.spec.ts`、`06-support.spec.ts` |
| AI 辅导、举报和通知 | 服务不可用时明确说明状态。审核通知能返回对应记录。并发审核和会话操作遵守当前身份与记录状态 | `AiIntegrationTests`、`AiSessionConcurrencyTests`、`AiReportReviewConcurrencyTests`、`NotificationIntegrationTests`、`04d-student-ai-and-progress.spec.ts` |
| 内容管理、数据统计与运行维护 | 草稿编辑、发布和删除有相应状态及审计记录。检查统计与导出、文件处理、迁移、提醒和摘要任务 | `AdminLearningContentIntegrationTests`、`AdminAuditLogIntegrationTests`、`AnalyticsIntegrationTests`、`FileStorageServiceTests`、`MySqlMigrationSmokeTests`、`LearnerReminderJobsIntegrationTests`、`ReviewQueueDigestIntegrationTests` |

## 产品取舍

- 首次导航遇到页面资源中断时，应用保留地址并提供手动重试。该处理依赖应用入口脚本已经加载，无法覆盖整个网站断网或服务器完全无法访问的情况。已打开页面的后续导航失败不会触发自动刷新。
- 首页按最近加入的课程帮助学员接续学习。本周任务按计划顺序只展示一门可继续的课程，避免重复列出整条路线。课程仍按原规则计进度，不额外发放 XP。
- 学员仍是课程成员时，可以查阅已归档课程或已撤下课时的本人已交卷结果。离开课程后失去回看入口，再加入后恢复。未交卷的内容不会出现在成绩历史中。
- 客服草稿仅保存在当前页面内存，避免把工单正文写入浏览器持久存储。切换工单可以取回草稿。发送、直接解决、刷新或离开页面都会清除相应草稿。
- 版本校验和重试标识兼容旧接口调用。当前网页会发送相应字段。其他客户端要获得同样的冲突保护，需要按 [接口约定](README.md#notes) 传入这些字段。

## 验证边界

后端全量测试通过 1,487 项，无跳过。最高分查询改为数据库汇总后，另跑 78 项相关测试，覆盖课程、并发、评分、首页和接口文档。前端单元测试通过 2,781 项，桌面浏览器端到端测试通过 80 项。类型检查、生产构建、ESLint 和 Prettier 检查通过。专项复测与全量测试有重叠，不能相加计算独立用例数。

使用独立 MySQL 实例运行后端测试和演示环境。端到端测试使用 Spring Boot、生产构建的前端和 Playwright 桌面 Chromium，部分网络故障和第三方返回由测试模拟。另行查看了 1280 × 720 下的找回密码、管理员用户列表和课时成绩历史。

本次没有向真实用户发送邮件，也没有使用付费 AI、语音评测或视频通话服务。实际投递、第三方账号配额、麦克风及摄像头设备、外部视频的地区可用性和生产并发容量仍需在相应环境中验证。
