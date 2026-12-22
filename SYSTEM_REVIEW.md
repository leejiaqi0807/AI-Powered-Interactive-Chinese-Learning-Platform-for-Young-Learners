# MandarinSpark 系统审查与验收记录

2026 年 12 月 22 日至 23 日的[最新复审与可核查记录](output/audit/current/README.md)和[第一阶段修复与复测](output/audit/README.md)单独保存。下文保留 12 月 17 日审查时的结果。

2026-12-17 · 桌面浏览器 · 访客、学员、管理员

## 审查结论

本轮审查沿访客、学员和管理员的实际操作路径，核对了页面提示、接口权限、数据库记录与后续操作。优先处理会丢失作答、误导下一步、重复提交或让用户无法查证结果的问题。测试覆盖范围和仍需实机验证的条件列在文末。

## 第四轮审查

| 场景 | 预期结果 | 回归用例 |
| --- | --- | --- |
| 连接实际使用的库与配置不一致，或从旧表结构升级 | 拒绝重置错误的库。升级后保留旧错题及其关联记录，核对复合索引的列顺序 | `SchemaResetTests`、`MySqlMigrationSmokeTests` |
| 管理员重新发送或撤销邀请后，旧请求重试 | 仅当编号、发送时间及待使用状态都匹配时确认原操作。旧回执缺少发送时间时要求刷新 | `AdminUsersIntegrationTests`、`AdminUsersPage.test.ts` |
| 分级题被移到新级别，或已完成的单元前重新开放先修内容 | 已答题不会挤掉新级别的待答题，已完成单元不额外占用计划周数 | `LevelCheckIntegrationTests`、`PlanComposerTests` |
| 一边从复习列表清除题目，一边请求提示，或练习保存后响应丢失 | 先清除的题目不再消耗提示。重试保存沿用原作答和操作编号 | `HintLimitConcurrencyTests`、`04b-student-practice.spec.ts` |
| 登录失效，或在学员切换账号后收到旧页面的响应 | 卸载受保护视图。旧播放器不能用新账号提交答案或显示旧奖励 | `App.test.ts`、`StudentLessonPlayerPage.test.ts` |
| 关闭课时的活动或测验题编辑器，或两人先后修改同一分级题 | 放弃本地修改前需确认，取消后保留输入。分级题冲突后若重新加载失败，仍保留草稿 | `AdminLessonEditorPage.test.ts`、`LevelCheckQuestionDrawer.test.ts`、`03-admin.spec.ts` |
| 今天已获得经验值，仍未达到每日目标 | 日期标记和未达标说明同时出现，可打开经验值明细 | `StudentProgressPage.test.ts` |

## 第三轮审查

本轮从同一账号连续使用数天、管理员维护已发布题库、多人先后处理同一记录等场景出发。下表记录本轮发现和复验路径。文末只统计最终版本的一次完整回归。

| 实际操作 | 修复后的结果 | 回归用例 |
| --- | --- | --- |
| 学员答错题目后，管理员删除、重排并补入新题 | 闪卡、听力、配对、组句和打字按题目内容保留原标识。新题不继承已删除题目的错题和提示记录。旧格式听力、打字题在首次编辑时保留原有标识 | `AdminLearningContentIntegrationTests`、`ConfidenceHintsTypingIntegrationTests` |
| 浏览器跨年、休眠后恢复或跨日短暂断网 | 平台时区决定下一次日界。首页、学习路径、练习目标、计划、进度和 AI 额度按需刷新。恢复连接可重试。打字练习保留输入和焦点 | `LearnClockTests`、`RewardBadgeIntegrationTests`、`DashboardLayout.test.ts`、`07-practice-activities.spec.ts` |
| 在不同标签页加入和撤销加入班级、学习课程、提交或丢弃测验、调整计划、使用 AI | 相关页面从服务器重读。正编辑目标时保留原计划版本，跨日更新日期选项。选课回执到达前不会被旧请求覆盖。AI 用量达到上限或跨日重置时同步可用状态 | `StudentPlanPage.test.ts`、`StudentAiHelperPage.test.ts`、`04c-student-classes.spec.ts` |
| 同一浏览器的两个标签页全部已读再撤销，或独立浏览器重复标记同一条消息 | 同浏览器同步列表、筛选计数和铃铛。另一个浏览器的重复标记不会获得撤销他人操作的入口。页面在后台至少一分钟后返回，重新核对通知和主要学习数据 | `DashboardLayout.test.ts`、`NotificationsPage.test.ts`、`04d-student-ai-and-progress.spec.ts` |
| 访客留言后转去登录，学员带截图切换页面，管理员跨工单回复或跨举报审核 | 离开前询问。取消后保留输入和截图。每条记录单独保存未发内容，旧操作完成只清理对应草稿。另一人先结单时，原作者可复制未发送的内容 | `StudentSupportPage.test.ts`、`AdminSupportPage.test.ts`、`AdminAiReportsPage.test.ts`、`06-support.spec.ts` |

题目匹配优先保留内容完全一致的项，再匹配汉字与释义相同的项，或朗读文本与正确答案相同的听力题。每个旧标识最多分配一次。改动前已经被覆盖的历史错题无法仅凭数组位置还原。浏览器存储被禁用或在不同设备上使用时，页面无法即时收到其他标签页的变更标记，重新读取时以服务器记录为准。

## 第二轮审查

这一轮从操作中断、多人编辑和跨标签页使用入手。下表把每个场景对应到用户可见的结果和可复跑的测试。

| 实际操作 | 修复后的结果 | 回归用例 |
| --- | --- | --- |
| 待复习题目超过 20 道，首批全部跳过，随后再次开始复习 | 未复习的第 21 道会排到前面。只有完成复习才调整队列。跳过保留原答案与错误次数，也不会获得清题奖励 | `MistakesAndXpIntegrationTests`、`MySqlMigrationSmokeTests` |
| 从复习列表第二页点进指定题，再回到列表 | 保留来源和页码。单题已清除、来源不匹配或属于其他账号时，不显示题目或转入另一组。完成后可继续复习同一来源 | `StudentRevisionSessionPage.test.ts`、`04b-student-practice.spec.ts` |
| 复习中，另一个标签页先清除了末题 | 保留已答题目，跳过失效题。中间题失效后，后续答案仍匹配各自的版本。最后一次提交响应丢失时使用相同的操作标识重试 | `StudentRevisionSessionPage.test.ts`、`04b-student-practice.spec.ts` |
| 学习、复习或六类练习中后退、换组或刷新 | 开始作答后离开需确认，取消后可原地继续。网页刷新由浏览器提示。已提交的练习不再询问，未完成的练习离开后需从头开始 | `StudentLessonPlayerPage.test.ts`、`StudentPracticePage.test.ts`、`04b-student-practice.spec.ts`、`07-practice-activities.spec.ts` |
| 测验输入后立即离开、稍后恢复，或重考时主动丢弃本次作答 | 保存并离开会等待最后一次写入。写入失败时保留当前输入，仍可重试或明确放弃未保存的文本。丢弃当前作答不会删除历史成绩 | `StudentQuizPage.test.ts`、`04c-student-classes.spec.ts` |
| 同时打开两个相同练习和进度页 | 一个页面完成后，其他页面从服务器刷新经验值、进度或复习列表，正在作答的题组不因推荐顺序变化而切换。重复完成不重复奖励 | `StudentPracticePage.test.ts`、`04b-student-practice.spec.ts` |
| 管理员在录题后切换练习类型，或只修改分级题正确选项后关闭 | 切换类型先确认，取消保留输入，确认后保留标题和等级。退出未保存的编辑需要确认，恢复原内容后不再提示 | `PracticeSetEditor.test.ts`、`LevelCheckQuestionDrawer.test.ts`、`AdminPracticeLibraryPage.test.ts`、`03-admin.spec.ts` |

## 第一轮发现与修复

| 原有问题 | 调整后的行为 | 可复查的用例 |
| --- | --- | --- |
| 管理员改一道题，可能清空学员整份未交卷的答案 | 按完整题目及选项逐一匹配，保留未变题目的原始标识和答案。发布会更新未交卷版本，旧页面不能覆盖或丢弃作答。另修复大分值计算最高分时的整数溢出 | `ClassQuizConcurrencyTests` 验证改一题后保留四题，学员重新读取并补答可得满分。`StudentClassJourneyIntegrationTests` 覆盖大分值 |
| 练习奖励和掌握程度容易混淆，成绩保存后列表刷新失败仍显示旧状态 | 闪卡首次完整复习可获经验值，全部答对才计入技能完成度。已保存的成绩会立即反映到列表，重试只重新读取列表 | `StudentPracticePage.test.ts`、`PracticeIntegrationTests` |
| 进度页将无内容显示为零进度，推荐入口可能指向已经完成的练习 | 无已发布内容时单独说明。按实际未完成内容推荐练习或学习路径。阅读目标完成闪卡后，首页与本周任务都转向同一组配对练习 | `MistakesAndXpIntegrationTests`、`LearningPlanIntegrationTests`、`StudentProgressPage.test.ts` |
| 有学习记录但未达标的日期与没有学习的日期难以区分 | 进度日历展示每天经验值的来源和合计。达标记录单独判断，当天提高目标不撤销已取得的连续学习记录 | `MistakesAndXpIntegrationTests`、`04d-student-ai-and-progress.spec.ts` |
| 工单关闭再重开时，最后一条消息可能不变。学员也无法回看自己提交的截图 | 回复或关闭前同时核对消息和工单版本，已提交操作可用原标识重试。截图读取同时校验学员、工单和消息，结单后仍可回看 | `SupportIntegrationTests`、`SupportConcurrencyTests`、`06-support.spec.ts` |
| 刷新页面后，学员无法再查看或举报已保存的 SparkBot 答案 | 按本人账号分页回看，读取时再次遮盖可识别的个人信息。服务不可用时仍能查阅和举报。清空全部对话需明确确认，期间有新回答则先刷新并重新确认 | `AiChatPersistenceTests`、`AiProviderIntegrationTests`、`AiAskTab.test.ts` |
| 统计导出混合当前规模、累计请求和区间数据，难以判断哪些学员需要帮助 | CSV 分区展示统计范围。页面与导出都说明“需要帮助”按所选时段内每位学员已交卷测验平均分低于 60% 计数 | `AnalyticsIntegrationTests`、`AdminAnalyticsPage.test.ts` |

## 业务验收路径

下表列出本次审查的主要判断依据。测试名可在 `backend/src/test`、`frontend/src` 和 `frontend/e2e` 内查找。接口字段及复现命令见 [README](README.md#tests-and-checks)。

| 路径 | 需要成立的结果 | 主要验证入口 |
| --- | --- | --- |
| 从公开页面进入应用 | 首次路由资源加载失败可以在原地址重试。访客访问受限页面先登录，正确角色返回原目标。错误角色不能进入另一个角色的页面或读取对应数据 | `02-auth-and-access.spec.ts`、`SecurityLayerContractTests`、`AuthControllerIntegrationTests` |
| 注册、找回密码、改邮箱与邀请 | 邮件暂停时提前提示。已有待确认操作仍可取消，恢复检查本身不发送邮件。找回密码的反馈不暴露地址是否注册 | `EmailDeliveryDisabledTests`、`EmailConfirmationIntegrationTests`、`ForgotPasswordPage.test.ts`、`AccountSettingsPage.test.ts` |
| 账号与会话 | 停用后原会话失效，不能停用自己的管理员账号。经历停用再启用后，旧详情页也必须重新核对，避免覆盖新决定 | `AdminUsersIntegrationTests`、`UserConcurrentUpdateTests`、`RefreshTokenRotationConcurrencyTests`、`AdminUsersPage.test.ts` |
| 分级、目标、计划和首页 | 草稿替换后旧页面不能确认它。已加入课程可从本周任务返回下一课，退出、归档或完成后不再推荐该入口。已完成和无可计入课时两种状态都没有落后天数 | `LearningPlanIntegrationTests`、`LearningPlanConcurrencyTests`、`StudentPlanPage.test.ts`、`05-student-setup.spec.ts` |
| 学习路径、练习、复习和奖励 | 检查点按先修条件解锁。过期作答不清除较新的错题。分来源复习可接续到另一来源，每日复习奖励仍由两组共享 | `LearnPathIntegrationTests`、`PracticeIntegrationTests`、`MistakesAndXpIntegrationTests`、`LearningRewardsConcurrencyTests` |
| 课程发布、加入、退出和撤销 | 未发布的内容不对学员开放。旧加入请求不能在退出后恢复成员关系。再次主动加入保留进度，旧撤销操作不能删除新成员关系 | `AdminClassAuthoringIntegrationTests`、`StudentClassJourneyIntegrationTests`、`ClassProgressConcurrencyTests` |
| 课内活动、测验和回看 | 活动内容变更后须重新加载。重复确认同一次完成只计一次。测验旧页面不能覆盖、清空或丢弃新答案。重新读取原作答可直接打开已交卷结果，历史记录排除未交卷和他人数据 | `ClassQuizConcurrencyTests`、`StudentClassJourneyIntegrationTests`、`StudentQuizPage.test.ts`、`04c-student-classes.spec.ts` |
| 学员支持、访客留言和工单队列 | 邮件暂停时学员仍能收到站内回复，访客回复保留在编辑器。切换工单时草稿互相隔离。解决后撤销只适用于本次确认返回的工单版本 | `SupportIntegrationTests`、`SupportConcurrencyTests`、`AdminSupportPage.test.ts`、`03-admin.spec.ts`、`06-support.spec.ts` |
| AI 辅导、举报和通知 | 服务不可用时明确说明状态。审核通知能返回对应记录。并发审核和会话操作遵守当前身份与记录状态 | `AiIntegrationTests`、`AiSessionConcurrencyTests`、`AiReportReviewConcurrencyTests`、`NotificationIntegrationTests`、`04d-student-ai-and-progress.spec.ts` |
| 内容管理、数据统计与运行维护 | 草稿编辑、发布和删除有相应状态及审计记录。检查统计与导出、文件处理、迁移、提醒和摘要任务 | `AdminLearningContentIntegrationTests`、`AdminAuditLogIntegrationTests`、`AnalyticsIntegrationTests`、`FileStorageServiceTests`、`MySqlMigrationSmokeTests`、`LearnerReminderJobsIntegrationTests`、`ReviewQueueDigestIntegrationTests` |

## 产品取舍

- 复习列表用于查找具体题目，复习队列负责轮换。新加入和再次答错的题目优先，已复习的按上次复习时间从早到晚排列。同一优先级下先复习有把握却答错的题，再按出错时间从早到晚排列。V11 迁移只增加可空时间列和索引，旧记录从未轮换状态开始。
- 跨标签页只传变动标记，刷新时用当前账号向服务器读取。浏览器禁用站点存储时需重新进入页面获取更新。浏览器是否弹出刷新或关页提示取决于浏览器和交互状态，未提交的学习进度不会持久保存到本机。

- 技能百分比描述已发布学习内容的完成比例。它不能诊断学员能力，界面以“完成率最低”说明推荐依据。
- SparkBot 历史只供回看和举报。新对话不继承旧上下文。清空对话不删除已经提交的举报副本，也不重置用量。其他页面若继续使用已删除的会话，会保留输入内容，让学员自行决定是否重新发送。
- 首次导航遇到页面资源中断时，应用保留地址并提供手动重试。该处理依赖应用入口脚本已经加载，无法覆盖整个网站断网或服务器完全无法访问的情况。已打开页面的后续导航失败不会触发自动刷新。
- 首页按最近加入的课程帮助学员接续学习。本周任务按计划顺序只展示一门可继续的课程，避免重复列出整条路线。课程仍按原规则计进度，不额外发放 XP。
- 学员仍是课程成员时，可以查阅已归档课程或已撤下课时的本人已交卷结果。离开课程后失去回看入口，再加入后恢复。未交卷的内容不会出现在成绩历史中。
- 工单与举报草稿仅保存在当前页面内存。切换记录可以取回草稿，确认离开、刷新或失去访问权限会清除页面草稿。管理员选择直接解决工单时会丢弃对应的未发回复。
- 版本校验和重试标识兼容旧接口调用。当前网页会发送相应字段。其他客户端要获得同样的冲突保护，需要按 [接口约定](README.md#notes) 传入这些字段。

## 验证边界

第四轮后端全量测试通过 1,597 项，无失败、错误或跳过。前端 173 个测试文件共 2,958 项单元测试通过。桌面浏览器端到端测试同一次运行通过 90 项。类型检查、生产构建、ESLint、Prettier 和 `git diff --check` 均通过。重复运行的测试与临时视觉检查不计入总数。

桌面流程结束后，用[只读 SQL](backend/src/test/resources/desktop-regression.sql)核对演示库。六类练习均有完成记录，账号角色与学员档案、学习计划、XP 流水、作答与分数、课程、通知、举报和工单等 25 项检查均返回 0 条不一致记录。这一结果适用于本次演示数据。

第四轮还用只读查询为全部 25 项检查构造了反例。测验状态与分数检查检出 3 条，举报处理人与说明检查检出 5 条，其余各检出 1 条。反例只在查询期间存在。

四轮均使用独立 MySQL 实例运行后端测试和演示环境。第二轮另按 V1 和 V5 的原表结构导入 6 条演示错题，执行 V11 后逐列比较，原记录全部保留，新字段均为空。独立数据库的 Flyway 历史和复合索引顺序均已核对。

端到端测试使用 Spring Boot、生产构建的前端和 Playwright 桌面 Chromium。部分网络故障和第三方返回由测试模拟。第一轮使用本地模拟服务验证了问答入库、读取、举报、清空及角色隔离。桌面视觉检查使用 1280 × 720，第一轮检查了进度日历、经验值明细、历史回答和管理员统计页，第二轮检查了中文、英文、马来文的复习列表与测验退出对话框。题库中由作者提供的外语题干和释义保留原文。

第三轮在同一桌面尺寸下核对了中、英、马来文离开确认框的文字、按钮和取消后的输入。浏览器跨年测试使用模拟时间和日目标响应，另由后端测试覆盖平台时区、夏令时切换的 23 小时与 25 小时日期及跨年边界。

第四轮在 1024、1280、1440 和 1920 像素宽的桌面 Chromium 中测量活动标题和闪卡释义的换行样例，并在普通与强制颜色模式下检查进度日历样例的日期标记、图例及键盘焦点。

本次没有向真实用户发送邮件，也没有使用付费 AI、语音评测或视频通话服务。实际投递、第三方账号配额、麦克风及摄像头设备、外部视频的地区可用性和生产并发容量仍需在相应环境中验证。
