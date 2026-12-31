# MandarinSpark 桌面端质量检查

## 数据库安全门槛

[运行和发布手册](db_operations.md) · [凭据、巡检与证书](db_custody.md) · [受限逻辑备份及恢复](db_restore.md)

后端检查在真实临时 MySQL 上执行 V0、V3、V4 至 V7，先销毁 V4 源再导入另一实例。每个桌面组先使用一次性身份迁移，随后收回该身份。业务应用以逐表授权运行，造数工具独立，均验证服务器身份。发布汇总需要 db_release、db_restore、db_custody 和全部桌面组 restricted_db 成功记录。普通开发与演示配置不具备发布资格。

## 入口

在独立的完整源码副本里执行以下命令。命令中的 Python 是 3.14，Windows 使用 python，Linux 使用 python3。测试使用回环地址，不需要开发库、线上配置、云账号、AI 密钥或邮件凭证。不要把任何 .env、backend/config 私有文件或上传目录放进测试副本。

| 本地验证 | 在项目根目录运行 |
| --- | --- |
| 前端安装、ESLint、格式、类型、构建、单元覆盖率 | `python qa/check.py web` |
| 后端编译、测试、打包、覆盖率 | `python qa/check.py server` |
| npm 和 Maven 依赖检查 | `python qa/check.py dependencies` |
| 核对浏览器用例分组 | 前端已 npm ci 后执行 `python qa/selection.py` |
| 独立浏览器组 | `python qa/check.py desktop`，可将 desktop 替换为下表任一组名 |
| 全部检查与发布门槛 | `python qa/check.py all` |
| 只验收已有结果 | `python qa/check.py release` |

准备 JDK 27、项目 Maven Wrapper、Node 26.15.1、npm 12.2.3、MySQL 26.10.0.1 的 mysqld、mysql、mysqldump，以及 OpenSSL、JDK keytool、FFmpeg。把可执行文件目录放入 PATH。Ubuntu 24.04 需要 libaio 和 libnuma，见工作流。MySQL 必须支持 innodb_native_foreign_keys。不要以 Linux root 身份运行 mysqld。首次执行浏览器测试前在 frontend 目录执行下列命令，安装与锁文件匹配的 Chromium。

```sh
npm ci --no-audit --no-fund
node node_modules/@playwright/test/cli.js install chromium
```

Linux 全新主机可加 --with-deps 安装浏览器系统库。安装和依赖扫描需要外网。用例只使用合成账号，模拟 AI、邮件和实时媒体。首次运行需要腾出构建、浏览器缓存、临时库及失败追踪的空间。完整串行执行需要数小时，过期、跨日、冷却及音频测试用真实经过时间，机器不要休眠。npm ci 会重建该副本的 node_modules，Maven clean 会重建该副本的 target。不要在运行本地开发服务的目录并发执行。

## 隔离和数据生命周期

- qa/lab.py 仅传递运行工具必需的环境变量。每个后端或浏览器组都有独立的临时数据目录、随机端口和新生成的数据库口令。禁用 MySQL X、外部文件导入及二进制日志。核对实际数据目录、绑定地址、端口和外键设置后才进入测试。测试代码在重建表前再次检查目录，开发库和生产库不属于测试目标。
- 数据迁移采用应用的 Flyway 脚本。demo 初始化器、教学样例、语音桩和模型回环网关位于测试路径。普通路由策略只接受系统允许的模型目标。模拟协议的测试上下文仅允许回环 HTTP。浏览器使用桌面 Chromium，每组仅一个 worker，重试次数为零。测试分组允许使用独立的前后端、假 SMTP、模型端口，并复用预编译资源。
- 既有已授权学习场景显式准备选择数据。privacy.spec.ts 跳过预授权夹具，从新注册的零选择账号开始，验证三类授权、另一标签页撤回和本人导出。管理员、学习者和访客用例检查最终界面及后端结果，涉及并发的场景还会读取数据库或模拟服务计数。
- 测试退出时关闭本组 MySQL 并删除本组临时目录。若进程被强制终止，先核对进程、端口和临时目录的对应关系，只停止该次执行创建的实例。确认无存活进程再移除对应 spark-qa-* 目录。禁止按名称批量终止 mysqld、java 或清空其他数据库。
- 正常构建会移除浏览器测试标记。发布门槛同时扫描 JS 与生产 jar。浏览器用的是开启测试定位标记的构建，另行验证普通生产构建。没有推送、自动部署或真实外部发送步骤。

## 浏览器分组和业务证据

| 组名 | 关注结果 |
| --- | --- |
| admin_mfa | 管理员首次绑定、离线恢复材料回读、双会话登录、操作复核与远程撤销。真实等待验证周期，禁用截图、录屏及追踪 |
| desktop | 访客导航、注册、登录、多语言、账号导出、计划、词卡、听力、拼写、描红、配对、复习、课程、测验、积分、管理员编辑、桌面宽度、失联恢复及跨页一致性 |
| study、revision、sessions、multi | 空状态、等级迁移、草稿恢复、修订、角色权限、并发、续会、通知、课程可见性和完成记录 |
| business、curriculum、library、courses、catalogue | 按业务链路核对界面、数据库和历史记录，包含完整课程发布、入班、退出及大目录翻页 |
| providers、provider、editor、retention、operations、delivery | 多协议模拟、异常响应、超时、异步历史、故障切换、举报、通知与后台操作。providers 明确开启平滑滚动以复验对话阅读位置。operations 特意关闭邮件 |
| mail、identity、visitors、account、closure、conflicts、mail_lifecycle、jobs、digest、service-en、service-bm、service-zh | 验证、改邮、重设、邀请、支持回复、任务与摘要，仅回环收件箱 |
| expiry、timers、batch | 一小时令牌真过期、短会话实际失效、续会、批量清理 |
| midnight、midnight-ai | 跨真实平台日、冷却解除、额度和学习计数重置 |
| voice | 模拟语音评测协议、浏览器录音、真实解码、异常格式、十分钟撤回期限和五分钟录音 |
| volume | 用模拟请求验证高容量用量记录、导出行数边界、排序、脱敏和操作审计 |

清单通过 Playwright --list 重新生成。包含需要同时开启模拟邮件和模型的场景。qa/selection.py 逐项核对各组与全量清单的用例 ID 及出现次数。两个历史 *.diagnostic.ts 会在临时副本改写业务时钟，属于额外诊断，不能用于替代同版正式用例。

管理员变更另查 [管理员安全与紧急恢复手册](P1-02-管理员安全与紧急恢复.md)。后端检查同时执行管理员凭证保管工具与分级告警自测。管理员绑定和恢复用例只允许使用临时目录与合成数据。不得用真实账号或生产密钥运行。

## 定位和复验

1. 在 qa/results/summary 查看每组 JSON。按 source、commit、run 区分版本。后端查看 suites、failures_at 和行号，前端查看文件及失败索引，浏览器查看 cases 的文件、行号、耗时与状态。发生初始化失败时先核对工具版本、可用空间、端口和依赖下载。
2. 在隔离副本缩小复现范围。例子如下。

```sh
python qa/lab.py -Dtest=PrivacyIntegrationTests,CostGuardIntegrationTests
python qa/browser.py prepare
python qa/browser.py desktop privacy.spec.ts
```

前端单文件可在 frontend 运行 `npm run test:unit -- src/api/privacy.test.ts`。只执行失败项时若依赖前一项创建的数据，重新跑整组。保留原始失败结果并定位原因，禁止通过改重试次数、裸等待、跳过断言、仅检查 HTTP 200 来消除失败。

3. 本机可检查 backend/target/surefire-reports、backend/target/site/jacoco、frontend/coverage、frontend/test-results 内部结果。用 `node node_modules/@playwright/test/cli.js show-trace 路径` 在本地查看失败追踪。原始追踪、下载、XML、模拟邮箱、测试数据库与私有日志可能含会话信息，禁止提交或上传。排查后销毁临时副本。
4. 修复后先复现受影响组，再从干净副本完整重跑。不得把不同版本或不同工作流运行的分数组合成一次验收。

## 合并与发布

工作流监听 push、pull_request 和手动运行。只读仓库，不保存 checkout 凭证，不使用生产密钥。各组失败互不取消，最终 release-gate 需要所有前置检查成功且浏览器清单逐项相符。只上传经过筛选的摘要，保留 14 天。合并前查看每组输出，发布前复核同一提交的门槛和人工检查单。工作流在本地存在不代表远程已启用，仓库管理员需在获授权后设置必需检查和分支规则，手工发布入口也必须遵守检查单。

- 前端至少 4,186 项，必须全部通过。行、语句、函数、分支最低覆盖率分别为 96%、94%、94%、90%。
- 后端至少 159 个套件、2,084 个测试，失败、错误、跳过均为零。JaCoCo 行和分支最低为 85% 和 75%。检查关键类及变更行的未覆盖分支，整体统计不能代替关键场景。
- 浏览器至少 643 项，分组不重不漏，禁止 only、失败后重试、预期失败和跳过。实际成果以完整运行输出为准。
- npm audit 的 high 或 critical 阻断，Maven 解析后的直接及传递依赖按公开坐标和版本查询 OSV。发现公告、查询失败、返回不全均不得放行。修复、升级或重新评估要保留来源和版本证据。生产 jar 必须包含单个 Nimbus JOSE + JWT 实现，禁止引入旧版 JJWT 组件。扫描结果只反映查询时已知的通告。
- 提交新功能时同时增加正常、边界、空值、拒绝与恢复用例。写操作补充重复请求和并发一致性。数据库迁移补充空库、旧版升级、约束与重入验证。增加新的浏览器专用配置时同步维护 playwright.config.ts、qa/browser.py 和分组核对。变更外部供应商时用离线桩覆盖超时、异常码、重复结算、拒绝授权和无凭证降级。
