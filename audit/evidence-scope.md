# 浏览器与辅助验证的证据边界

按 `frontend/e2e/*.spec.ts` 的测试体、参数化分支及调用的辅助函数归类。下文省略 `.spec.ts`，行号指向测试声明或具体操作。本文只说明脚本能证明什么，实际执行和通过情况以各组日志为准。混合测试可同时出现于多类，不能相加计算完整流程数。

## 没有操作页面控件的实例

| 类型 | 脚本与行号 | 可核实的范围 |
| --- | --- | --- |
| 仅 HTTP，共 5 个实例 | `02-auth-and-access:289,298` | 学员和管理员各 1 例，未登录 1 例。检查 4 个端点的 200、401、403 |
| 同上 | `04d-student-ai-and-progress:31` | 1 例。关闭 AI 时检查状态、聊天事件流、对话、出题和故事返回值 |
| 同上 | `11-hints-and-publication:108` | 1 例。对话不可用时调用摘要、删除记忆、恢复和读回 |
| 仅浏览器直访，共 2 个实例 | `01-public:162`、`workspaces:37` 的 guest 分支 | 前者直访 6 个公共页检查标题、页尾与主内容。后者直访受保护地址检查重定向、登录入口和越权请求缺失 |

未发现仅执行 SQL 的独立 `test`。`library-courses:26` 是组前数量检查。当前 `audit/reporter.mjs` 的 `onEnd` 在组末使用同一只读快照运行 `invariants.sql` 和 `supplement.sql`。检查只覆盖当时仍在库中的状态，不能证明每一步都经过页面或所有表都有测试数据。历史运行的规则范围见[原验收记录](desktop-audit.md)。

## 有浏览器操作，但目标功能仅检查加载或恢复

- `02-auth-and-access:44,252,261` 检查停邮禁用、标题及返回链接属性。`13-entry-and-recovery:5` 和 `workspaces:37` 的学生及管理员分支检查书签、重定向和访问拒绝。登录、退出确实操作了表单或按钮，目标页面以直访为主。
- `10-desktop:26,95–163` 逐地址检查语言、标题、横向溢出及审计模式下的控件名称与截图。另有注册、语言保存、退出和放弃测验。`06-support:32` 检查截图选择器的键盘焦点。不能据此认定遍历页面的每个控件均已执行。
- `business-recovery:5–52` 的 16 个参数实例中，首次下载被中断，点击重试后核实真实 GET 200、内容恢复和路径。`02-auth-and-access:29,73,105`、`20-learner-navigation:15`、`30-changed-meanwhile:195` 侧重资源下载、会话或服务故障恢复。恢复后的目标业务另需相应流程佐证。

## 浏览器流程中由接口或数据库完成的部分

| 脚本与行号 | 非页面步骤及对应的实际操作 |
| --- | --- |
| `12-class-contract:7–131` | 建班、编写、发布、入班、答题、清空、恢复和丢弃均直调接口。仅 129–131 行登录学生端并检查详情。另见 `publication:205` 的浏览器编写至结课流程 |
| `05-student-setup:356`、`08-workflows:139,183`、`19-class-questions:73–137` | 管理员改分级题、会话令牌和无效参数检查、课节内容与活动准备经 API。后者十种题型的编写、发布和作答在浏览器中进行 |
| `27-corrections:128,152,180`、`28-continuity:68–116,138,170,222,260,318,489,526` | API 执行部分单元上下架、跳题完成、入班、其他设备的活动和交卷、学员工单及课节归档。界面验证变化后的引导、冲突与后续操作 |
| `29-remaining-controls:144,156,216,298`、`30-changed-meanwhile:27,76,102` | 经接口准备退班、交卷、工单与举报的并发操作、建删草稿。页面核对恢复、冲突与复制 |
| `business-workflows:273–355`、`provider:270,513,1524` | 分页班级或 AI 出题所需的班级和课节经接口准备。辅助写入见 `support.ts:160`、`studentSupport.ts:39,57,81` |
| `business-volume:17–20`、`business-workflows:398–405`、`workspaces:80,276,441` | SQL 生成大量审计、用量和工单记录，设置双角色或过期窗口。后续检查导出、分页、协作和权限 |
| `business-plan:117,143,169,209,477,589`、`business-practice:159–165`、`business-transitions:52,320` | SQL 修改日期、题库发布状态及历史卡片缺省字段。验证修改后的状态机，无需等待自然跨日 |
| `jobs:18`、`mail:352`、`mail-lifecycle:134,179,189,352,465`、`provider:1223,1238,1478,2103,2129`、`voice:148` | SQL 改写调度标记、令牌与工单时间、限额及撤销期限。任务实际运行，发送与评分使用本地服务 |
| `courseJourney.ts:105–136`、`curriculum:65,293,389,416`、`business-library:143,178,195,213,362` | SQL 读取题目、选项或答案，随后通过浏览器作答。可验证计分、导航和持久化，答案内容的教学正确性仍需独立依据 |

## 故障注入与外部服务

- **替换业务响应**。`support.ts:188` 的 `vary` 修改实际回包，部分脚本直接构造 JSON。涉及 `02-auth-and-access:56,73,105`、`04b-student-practice:701`、`04c-student-classes:99`、`04d-student-ai-and-progress:183,294,341`、`05-student-setup:681`、`07-practice-activities:15`、`09-concurrent-editors:170,205`、`20-learner-navigation:15,36`、`24-plan-recovery:17,70`、`25-admin-recovery:74`、`26-conditional-states:20,44,60,76,97`、`28-continuity:340`、`29-remaining-controls:111,251,285,298,343`、`mail:233,444,505`、`provider:304,413,727`、`voice:238`。这些被替换的步骤只能证明界面如何处理相应状态。
- **仅改部分交互**。`31-locked-bookmarks:33–46` 首次将真实 409 去掉目标信息以模拟旧版本，再访和加入走当前服务。`workspaces:212–219` 改写注册同意字段后交给后端校验。`04c-student-classes:289`、`28-continuity:426` 延迟转发真实回包。
- **传输故障**。`support.ts:108` 的 `resetNextRequest` 默认中断请求。`support.ts:123,135` 的 `loseNextReply`、`deliverTwice` 先让服务处理写入，再丢弃响应。后者还比较两次投递。对应 `13-entry-and-recovery:23`、`publication:32,197,205`、`34-class-results:247`、`35-admin-transitions:22,132,203,275,319` 等。此类重试有真实读写，不能与纯模拟成功响应混同。
- **本地替身**。`frontend/playwright.config.ts:57–68,114–140` 限定 AI、语音评分和 SMTP 到本机。`localProvider.ts:28`、`localMailbox.ts:26`、`localSpeech.ts:10,78`、`provider:717`、`courseJourney.ts:31`、`09-concurrent-editors:108`、`19-class-questions:219,225` 覆盖本地模型协议、收件、合成录音、视频事件及外部素材。未据此验证公网送达、真实模型或麦克风质量、第三方视频可用性。

`observe.ts:4` 记录路径、响应和可选的控件事件。路径或 HTTP 状态本身无法区分替换回包、直接访问和完整操作。应结合上述脚本、实际断言和对应运行日志判断。
