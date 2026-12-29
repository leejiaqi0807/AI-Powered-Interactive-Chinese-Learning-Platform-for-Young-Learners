# 班级与课节审查索引

表内为业务路径与断言的对应关系。用例名指向 `frontend/e2e/<名称>.spec.ts`。各组实际运行结果以同轮的 Playwright 日志和 `checks.json` 为准。带编号的用例属默认组。管理员承担课程编写和发布，学生参加免费班级，访客仅预览。当前班级功能以活动与测验为考核单元，没有独立教师、收费、手工批改或审批入班流程。

## 桌面操作与结果

| 编号 | 前置条件与入口 | 操作、分支与最终检查 | 关联用例 |
| --- | --- | --- | --- |
| CL01 | 访客首页 → `/classes` → 班级详情 | 每个主题、清除、返回、过期页码及分类请求失败。仅显示可加入的班级，保留筛选，不展示作者，登录或注册后回到原班 | 01-public、08-workflows、14-entry-points、business-workflows |
| CL02 | 学生侧栏 Classes → My classes / Find classes | 空列表、全加入、全部归档、恢复、计划标签、12 条分页、分类及返回。请求失败可重试，统计区分已加入和可选数量 | 04c-student-classes、18-progress、26-conditional-states、business-recovery、business-workflows |
| CL03 | 学生 → 锁定预览或旧课节、活动地址 | 注册或登录，验证实际父班级，加入后恢复目标、查询与锚点。拒绝无权地址，请求丢失后读回，下载失败可重新打开，不重复入班 | 14-entry-points、28-continuity、31-locked-bookmarks、workspaces |
| CL04 | 学生 → 班级卡片与详情 | 加入、撤销、取消退班、确认退班、重新加入。另一标签同步名单，退出撤销未读提醒。归档与入班交错时拒绝新成员，原成员仅可查阅 | 04c-student-classes、business-workflows、business-notices、34-class-results |
| CL05 | 管理员 → `/admin/content` | 按类型、状态、班级或课节名检索与清空，拼音声调及特殊字符，打开预览、父班级与详情。检查草稿及未发布修改标签 | 03-admin、09-class-publishing、15-admin-handoffs、26-conditional-states、business-authoring |
| CL06 | 管理员 → New class / Details | 必填与长度、取消、创建、主题、简介、Learn 推荐单元、保存冲突与局部合并。公开修改传给访客和学生，删除草稿只清理本班记录，审核日志保留 | 03-admin、09-concurrent-editors、21-recovery、30-changed-meanwhile、business-authoring、business-transitions、workspaces |
| CL07 | 管理员 → 班级 → Lessons | 两单元上限、重命名及取消、新建课节、上移、跨单元移动、编辑器下载失败与恢复。首发要求两个单元各有已发布课节，总数 4 至 6。已发布班级不能撤下最后一个课节 | 09-class-publishing、12-class-contract、21-recovery、29-remaining-controls、34-class-results、business-authoring、publication |
| CL08 | 管理员 → 课节内容和预览 | 编辑标题与短语，添加、移除、检查录制文件，预览、取消发布、保存和放弃修改。视频实际播放后核对观看进度，媒体失败可反馈，支持人员接单答复 | 11-lesson-media、15-admin-handoffs、23-learner-recovery、30-changed-meanwhile、business-authoring、publication |
| CL09 | 管理员 → Activities / Quiz | 活动类型切换、专属卡片和回退短语、配对与描写，保存失败重试。测验涵盖十种题型、选项与答案、图片和声音、提示、反馈、删除与撤销，AI 草稿经人工核查才可发布 | 03-admin、19-class-questions、29-remaining-controls、business-authoring、provider、publication |
| CL10 | 管理员先建立新班级，学生随后加入 | 两单元四课节，逐一编写内容、媒体、三种活动与五道题。首发前访客不可见，发布后学生完成所有课节，刷新验证成绩与进度，管理员回看加入人数 | publication |
| CL11 | 管理员 → 已发布课节，学生已有答题记录 | 未交卷时改题仅移除该题的旧答案，学生收到冲突后刷新、补答并提交。交卷后题目锁定，需复制更正，原课撤下后仍可查历史，草稿不会覆盖旧分数 | 27-corrections、30-changed-meanwhile、34-class-results、business-authoring |
| CL12 | 学生 → 课节 → 观看、短语、活动 | 拖动、暂停、重试、标为看过、听发音、翻卡前后、画笔清空与重画、配错与纠正、提示、重做，重复回执只记一次。视频不计入四步，最后一个未完成项决定结课 | 04c-student-classes、09-class-activities、09-concurrent-editors、11-hints-and-publication、11-lesson-media、23-learner-recovery、28-continuity、34-class-results |
| CL13 | 学生 → `/student/quiz/:quizId` | 选择、键盘、输入、清空、前后题、保留、放弃、取消、恢复、交卷丢包、跨页改答/删除、课节停用。答案必须齐全，冲突后复核保存版本，进入下一活动或完成课节 | 04c-student-classes、11-hints-and-publication、19-class-questions、23-learner-recovery、28-continuity、publication、34-class-results |
| CL14 | 学生 → 测验结果及历史 | 重考、五条一页、前后页、失败重试、折叠与展开、最早记录、同分取最新、错误说明与 Ask、其他账号拒绝。两种成绩视图保留当前得分，同步最佳分数和可见权限 | 04c-student-classes、09-class-publishing、20-learner-navigation、34-class-results、workspaces、provider |
| CL15 | 学生 → 完整班级，管理员归档或恢复 | 逐节完成，核对进度、单次徽章、班级不奖励 XP、退班重入及学习计划。归档后禁止播放、答题和新加入，恢复后能继续 | business-courses、curriculum、library-courses、business-plan、business-workflows |

## 验证依据与边界

- 目录和入班涉及 `ClassCatalogueService`、`ClassAccessService`、`StudentClassService` 与 `class_enrolments`。课节和活动使用全局标识，实际父级由服务器核对。
- 编写由 `AdminClassController`、`AdminLessonController` 处理。`ClassAuthoringService` 校验班级版本，`LessonEditorService` 与 `LessonRevisionService` 区分线上版本和修订稿。检查 `course_packages`、`learning_modules`、`lessons`、`recorded_lesson_videos`、各活动及题目表。
- 学习由 `StudentClassController` 处理。`StudentClassActivityService`、`ClassQuizService`、`ClassProgressService` 关联 `class_activity_completions`、`quiz_attempts`、`quiz_attempt_answers`、`video_progress`、`lesson_progress`。每份已提交答卷都要与题目数、分值和正确答案关联一致。组末运行 `invariants.sql`，空表本身不构成流程证据。
- `courseJourney.ts` 通过只读 SQL 获取预置内容和答案供浏览器输入，使用本地替身模拟第三方播放器和朗读。演示组的 8 个班共 40 节，另有 Everyday Conversations 4 节。独立课程库 7 班共 28 节。外部视频可用性、真实发音与模型质量不在这些断言范围内。`11-lesson-media` 和 `publication` 使用本地 WebM 实际上传、读取、解码与播放。
- `12-class-contract` 部分步骤直接调用接口，`26-conditional-states` 等构造响应，`28-continuity` 部分前置状态经接口准备。它们只能证明对应接口或界面分支。完整编写到结课由 `publication` 在浏览器中串联。

## 此次修复

成绩页与历史详情仅读取首次进入时的数据。另一标签重考至满分后，数据库已有 10/10，先前 6/10 的结果仍显示最佳 60%。这也导致退班后旧页面保留成绩和操作入口。修复后两个视图都响应学习变化和页面恢复。根据原答卷编号重新读取，权限被拒时收起内容，重新入班后恢复。后台回包不得覆盖当前答题草稿。

## 定向回归证据

`frontend/e2e/34-class-results.spec.ts` 新增三条浏览器流程。

1. 学生从注册开始，实际提交六份答卷。按次核对 60%、100%、80%、20%、100%、0%，检验历史分页、断网重试、退出和重入、答卷编号与 XP。
2. 两个浏览器会话分别操作学生和管理员。学生先答两题，管理员修改并发布第二题。原答卷只保留首题，冲突提示后学生重新加载、答完、交卷至满分。管理员确认锁题，学生完成三项课内活动。另一标签的成绩页依次指向下一项，最后回到课节并刷新核对四步已完成。
3. 管理员跨单元移动已发布课节，同时修改标题和短语。在保存成功但响应丢失的情况下，访客看到新位置和旧标题。核对线上版及修订稿均在新单元。放弃修订稿后标题与短语恢复、位置保留，移回原单元后访客和数据库一致。

运行记录位于 `audit/verification/<组名>/targeted.log`。这些组存在交集，不累加为不同用例。

| 组名 | 结果及处理 |
| --- | --- |
| classes1 | 首条回归在修复前失败。重考后旧标签仍将 60% 标为最佳 |
| classes2、classes3 | 修复后首条单跑通过。与 04c、09-class-publishing、27、31 合跑 16/16，组末 53 条 SQL 检查无违规 |
| classes4、mapClasses | 新增第二条时首次合跑 1/2。脚本在路由跳转前记录了错误的课节地址，改为等待测验入口出现后取址，复跑 2/2 |
| mapClassesFinal | 三条均通过，组末 53 条 SQL 检查无违规 |

另运行两个测验页面的 Vitest 测试，120 条通过。包含重考已输入后旧请求迟到、后台刷新失败保留成绩并手动重试、退班后移除历史内容。相关页面及新脚本通过 ESLint、Prettier 检查。
