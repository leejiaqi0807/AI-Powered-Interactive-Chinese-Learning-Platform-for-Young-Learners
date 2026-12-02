# MandarinSpark

MandarinSpark 是桌面浏览器中的中文学习平台，界面支持英语、马来语和简体中文。访客可查找课堂，学员可制定学习计划、完成课程和练习，管理员负责内容发布、账号和运营。前端使用 Vue 3、TypeScript 和 Vite，后端使用 Java 21、Spring Boot 3 和 MySQL 8.4。

## 启动本地开发环境

在仓库根目录执行：

```sh
docker compose up --build -d
docker compose ps
```

服务就绪后打开 [MandarinSpark](http://127.0.0.1:5175)。健康检查位于 [API health](http://127.0.0.1:5175/api/v1/health)，开发接口说明位于 [Swagger UI](http://127.0.0.1:5175/swagger-ui.html)。Compose 首次启动时生成数据库凭据和 JWT 密钥，通过命名卷保存数据库和上传文件。正常停止使用 `docker compose down`，下次启动可继续使用相同数据。

需要调整端口或初始化首个管理员时，从 [.env.example](.env.example) 复制为同目录的 `.env`。自选 `WEB_PORT`，并同时提供 `DEFAULT_ADMIN_EMAIL` 和 `DEFAULT_ADMIN_PASSWORD` 来创建管理员。学员可通过注册页创建账号。默认关闭真实 AI 和邮件。

## 直接运行

1. 安装 JDK 21、Node.js 22 和 MySQL 8.4。为本地开发建立一个空的 utf8mb4 数据库，并给应用账号该库的迁移和读写权限。在运行后端的终端设置 `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USERNAME`、`DB_PASSWORD`。本地默认数据库名为 `ai_chinese_learning`，默认端口为 3307。
2. 在 `backend` 下执行 `.\mvnw.cmd spring-boot:run`。Maven 启动开发用的 local 配置。Flyway 应用版本化迁移，Hibernate 随后校验实体。私有本地设置可参考 [后端配置示例](backend/config/application-local.yml.example)。
3. 在另一个终端进入 `frontend`，执行 `npm ci` 和 `npm run dev`，打开 [本地前端](http://127.0.0.1:5174)。Vite 默认将 API 转发给 8080 端口；其他地址通过 `VITE_API_PROXY_TARGET` 设置。

演示模式用 `demo` profile，在每次启动时重建 `DEMO_DB_NAME` 指定的演示库并填充样例。请给演示与测试分别分配专用数据库。持久化环境使用 Flyway，已有库升级前应按该环境的备份和恢复流程操作。

## 验证

| 工作目录 | 命令 | 范围 |
| --- | --- | --- |
| `frontend` | `npm run lint`、`npm run format:check`、`npm run build` | ESLint、Prettier、Vue 类型检查与生产构建 |
| `frontend` | `npm run test:unit` | Vitest 组件、状态与客户端契约 |
| `backend` | `.\mvnw.cmd -B -ntp test` | Java 测试及真实 MySQL 集成测试 |
| `frontend` | `npx playwright install chromium`，再运行 `npm run test:e2e` | 启动隔离的演示后端，执行 Chromium 端到端测试 |

后端测试和 Playwright 共用上述 MySQL 连接变量。后端测试会重建 `TEST_DB_NAME`（默认 `ai_chinese_learning_test`），同时运行的测试进程应使用不同名字。设置 `RUN_MYSQL_MIGRATION_TEST=true` 会额外执行 Flyway 全新初始化与历史升级验证。设置 `TEST_DB_NAME` 时，测试账号还需要可以建立与删除以其名称加 `_reset_check`、`_upgrade_check` 后缀的专用库。未提供该变量时，两个小型建库测试分别使用 `schema_reset_check` 和 `migration_upgrade_check`。Playwright 会重建 `ai_chinese_learning_e2e`，使用 5185 和 8185 端口。在 Linux 或 macOS 上将 Maven 命令替换为 `./mvnw`。

## 可选服务

开发环境发送邮件需要 `SMTP_ENABLED=true`、`SMTP_HOST`、`SMTP_PORT`、`SMTP_USERNAME`、`SMTP_PASSWORD`，可用 `SMTP_FROM` 指定发件地址。默认使用 587 端口和 STARTTLS。配置 `FRONTEND_BASE_URL` 以生成正确的回访链接，必要时以 `PASSWORD_RESET_BASE_URL` 指定重置入口。

AI 文本服务由 `AI_ENABLE_REAL_PROVIDER`、`AI_PROVIDER`、`AI_API_KEY` 和 `AI_MODEL_NAME` 控制；发音评分读取腾讯 SOE 配置并使用 FFmpeg。视频对话由前端的 `VITE_TAVUS_DEPLOYMENT_ID` 启用。测试覆盖本地替身和服务不可用分支。实际供应商调用需要对应账户与有效配置。

## 本次接口变更

部署或对接自有客户端时，请同步更新服务端和前端。管理员编辑器读取教案时会收到正文、活动、题目、视频和整份教案的版本标识。替换现有内容时，应随操作传回打开编辑表单时对应的 `expectedRevision`。保存正文并立即发布时，同时传回整份教案的 `expectedLessonRevision`。重命名单元使用 `expectedTitle`，删除课堂草稿使用课堂页的 `deletionRevision` 作为 `expectedRevision`。冲突返回 HTTP 409，客户端应保留输入并让管理员核对已保存的内容。

Flyway V7 为新建的课时工作副本记录每道题对应的已发布题目。管理员编辑器可通过 `sourceQuestionId` 识别跨版本的同一道题，即使两道题的内容完全相同。升级前已存在的工作副本仍可从当前编辑器打开。旧窗口遇到来源不明或已删除的题目时，应保留输入并提示管理员重新选题。

升级已有实例前，请暂停写入，一并备份 MySQL 数据库、上传目录与当前运行版本。需要恢复到备份时点时，将数据库和上传文件还原到独立环境，使用配套旧版本核对课时、工作副本和已上传视频，再决定切换。恢复备份会回到备份时点，后续写入需要另行保全。

学员未入班时，课时或活动的 409 响应会附上 `data.lessonId` 及公开所属课堂的 `data.classIds`。从该链接入班时，请传入所要打开的课时，活动链接同时传入活动类型与 ID。目录中的普通入班沿用空请求体。计划首页的 `optionalClass.classId` 指向推荐课堂详情。

本次修改、验证范围和逐文件记录见[质量审查报告](quality-review/README.md)。
