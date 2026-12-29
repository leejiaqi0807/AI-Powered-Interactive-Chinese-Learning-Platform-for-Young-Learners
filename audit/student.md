# 学生学习、练习、计划和 AI 助手

## 已复现和修复的问题

### S1　首次建计划时，旧标签页的编辑会改回新草稿的隐藏字段

学生在两个标签页打开首次设置。甲生成旅行计划，用“编辑目标”输入新文字。乙生成留学计划，选择 HSK 2、每天 30–60 分钟和阅读。甲保存时服务器按版本返回 409。甲查看最新草稿后仍可以选择取消或重新生成。

旧实现直接重用甲的整份表单。重新生成后，服务器响应的原因回到了 `TRAVEL`，侧重变成空数组。组件测试同时捕获到每天时长回到了 1–2 小时。修复位于 [StudentSetupPage.vue](../frontend/src/pages/student/StudentSetupPage.vue) 的 `followLatestPlan`。冲突后只将弹窗内可编辑的目标选项、文字、日期带到最新草稿，沿用最新草稿的原因、时长、侧重和等级，仍需用户明确保存。

[取消与重新生成两条浏览器测试](../frontend/e2e/33-student-continuity.spec.ts) 均从注册开始，核对冲突提示、取消后保留乙的草稿、重新生成后保留甲的文字、刷新后摘要、启动路径、首页首课和学习计划等级。SQL 在冲突前后及启动后核对 `learning_plans`，最终只有一条已激活且已确认的计划。修复前取消通过、重新生成失败，修复后两条通过。另有 [组件回归](../frontend/src/pages/student/StudentSetupPage.test.ts)。

### S2　另一标签页已完成推荐套题，结果页仍指向该套题

学生完成第一套卡片，用新标签页打开结果上的“下一套”并完成第二套。模拟原标签页刷新目录失败，原结果和奖励应保留。点击重试后，原页面已显示第二套完成，下一套链接仍指向第二套，而新标签页已指向第三套。

[PracticeTypeView.vue](../frontend/src/components/learn/practice/PracticeTypeView.vue) 原来只检查推荐套题是否仍在目录中。现在保存成功后先显示服务端回执，拿到新目录后按 [PracticeSetDirectory.nextSet](../backend/src/main/java/com/example/aichinese/service/learn/PracticeSetDirectory.java) 的顺序查找后方未完成套题，再从头查找。全部完成时只推荐直接后继，末尾转下一类练习。当前套题被撤下时仍保留已保存的结果。

[浏览器回归](../frontend/e2e/33-practice-handoff.spec.ts) 在旧版确认链接错误，修复后通过。学生继续打开第三套，标记一张卡片“还在学习”，从复习列表答对，取得 10 XP，再点“继续学习”回到学习地图。数据库中三个不同套题各有一次完成记录，待复习条目为零。[组件测试](../frontend/src/pages/student/StudentPracticePage.test.ts) 另覆盖向前查找、从头查找和全部完成后的后继选择。

### S3　课后复习、重复提交和升级跳转

[补充浏览器测试](../frontend/e2e/33-student-continuity.spec.ts) 已通过。新生从首页进入第一课，首题答错，第二题音频未播放即跳过，在反馈页重试音频，四道后续题均答对。结果为 80%、10 XP 和 First Steps 徽章，仅一条错题。课后直接打开复习，先答错再重做答对。服务器提交成功后丢弃首次响应，用户在原页面重试，核对两次请求、返回结果相同，累计 XP 为 25，含当天首次达标奖励，错题只清除一次。回到首页继续逐课操作，跨入第二级时用 Enter 打开复习，关闭升级对话框仍到复习页。核对复习总数、进度页等级及徽章和实际完成课数。

## 运行记录

下表是上述修复的定向验证。完整验收以同一版源码的全系统运行记录为准。路径以本机 `audit/verification/` 为根，属于忽略提交的测试产物。每个目录含 `targeted.log` 和 `targeted.checks.json`，失败目录另存浏览器轨迹。

| 目录 | 结果 | 内容 |
| --- | --- | --- |
| student1 | 1 通过、1 失败 | S1 修复前，重新生成分支触发错误 |
| student2 | 22 通过 | S1 修复后，05、24 和 S1 两个分支 |
| student3 | 3 通过 | S1 两分支及 S3 |
| mapStudentBefore | 1 失败 | S2 修复前，链接期望 `set=3`，实际 `set=2` |
| mapStudent | 4 通过 | S1、S2、S3 全部新增用例，53 项数据库规则均无冲突 |

定向浏览器运行使用独立 MySQL 和本地后端、Vite 生产构建及 Playwright 桌面 Chromium。新增用例的 SQL 仅读取各自新建学生数据，模拟断线发生在浏览器边界。S3 使用可控制首次播放失败的本地语音替身。补充检查包括设置页、练习页和练习组件的 7 个 Vitest 文件，共 220 项通过，6 个变更的前端文件 ESLint 通过。

## 业务路径与测试索引

下表列出入口、前置条件、操作、分支和需要验证的结果。文件名位于 [frontend/e2e](../frontend/e2e)，数字为对应文件前缀。索引是查找证据的入口，各用例的本轮状态和控件触达记录按完整运行结果查阅。表内存在某个用例本身不代表其全部分支已通过。

| 入口与参与方 | 用户操作及业务结果 | 用例文件或编号 |
| --- | --- | --- |
| 访客、管理员、学生进入学生专属页 | 未登录先登录并回原链接，其他角色拒绝；旧地址、刷新、断线和会话恢复后保留正确目的地 | 02、13、20、21、workspaces |
| 新生注册进入首次设置 | 稍后再设、撤销离开、草稿丢失或超期、日期上下限、无日期、各自评等级、测评失败重启、改变选择、并发替换、确认后从首页进入指定课程 | 05、24、28、33-student-continuity、business-plan、business-transitions、business-workflows |
| 已有计划的学生从 Progress 进入计划 | 选择优先班级、调整目标、重建、改时长、并发编辑、放弃修改；复测后保留旧等级或应用新等级，后续课程与里程碑一致 | 05、08、09-preferences、18、24、26、27、29、business-plan、business-courses、provider |
| 首页、Learn、单元指南、课程播放器 | 打开当前课，检查锁定与复习入口，答题、听读、拼句、提示、跳过、录音或拒绝麦克风，完成或离开；首奖、重玩、每日复习、检查点失败再试、内容撤回及重发后验证解锁 | 04a、09-preferences、11-hints、21、23、27、28、29、30、33-student-continuity、curriculum、concurrency |
| 学生进入 Practice，管理员发布、撤下或恢复套题 | 分组检索、无匹配、直接链接、六类练习逐套完成，试错及放弃、音频失败、重试、拼音候选、描红、提示、答案置信度、结果保留、再练、跨页同步和重复奖励控制 | 04b、07、08、11-hints、16、20、23、33-practice-handoff、business-library、business-practice、business-transitions、business-workflows |
| 课程或练习出错后进入 Revision | 来源筛选及分页、单题与分批、过期或无效选择、答错、跳过、清除、并发再次答错、恢复丢失回执、空列表、回到学习 | 04b、08、20、26、33 两文件、business-library、business-practice |
| 首页、Practice、Account 和 Progress | 每日目标和提示偏好跨页生效，日历及明细、跨日、连胜中断、经验等级、徽章、弱项建议、学习记录和奖励账本相符 | 04a、04d、07、09-preferences、18、23、26、33-student-continuity、business-practice、business-recovery |
| AI Helper 的 Ask、Talk，学生及复核管理员 | 功能关闭或用量达限、提问与停止、历史与清除、重试和超时、文字或语音对话、六类场景、记忆与撤销、摘要、视频失败回退、举报决定及通知回查 | 04d、06、20、21、26、29、provider、workspaces |
| AI Helper 的 Quiz、Story、Voice | 题目数量和输入限制、无效结果、答案计分、拼音与翻译、朗读、语音录制或上传、手写、关联课程撤回、历史删除与恢复、结果举报、分钟及每日配额 | 04d、provider、voice |

数据核查按业务链路关联 `/api/v1/students/plan`、`learn`、`practice`、`mistakes`、`progress` 和 `/api/v1/ai`。核心表包括 `learning_plans`、`learning_plan_steps`、`learn_lesson_completions`、`practice_answers`、`practice_completions`、`learning_mistakes`、`points_transactions`、`daily_streaks`、`student_badges`、`operation_receipts`、`ai_usage_quota_counters`、`ai_usage_logs`、`ai_response_reports` 和 `notifications`。

## 验证边界

- 现有部分用例用 API 或数据库建立特定起始状态，另有 `vary` 或路由替身构造控制分支。这类结果仅证明对应条件下的操作与反馈，需要结合完整实栈流程判断。
- AI 文本、口语服务和视频嵌入使用本地提供方或测试替身。外部供应商鉴权、计费、真实生成质量、真人通话及实体录音设备未在这些用例中验证。
- 此处的四条新增实测覆盖上述具体条件，其他角色、班级管理和账号生命周期另有专门用例。测试总数不能说明每一种状态组合均已运行。

