# MandarinSpark 桌面应用运行版本

此处记录 2026 年 12 月 27 日的安装基线。依赖以 [Maven 配置](../backend/pom.xml)、[Wrapper 校验和](../backend/.mvn/wrapper/maven-wrapper.properties)和 [npm 锁文件](../frontend/package-lock.json)为准。面向当前桌面 Chromium 和 Edge。

| 部分 | 使用版本 | 要点 |
| --- | --- | --- |
| 数据库 | [MySQL Community](https://dev.mysql.com/downloads/mysql/) Windows 包 26.10.0.1，服务器 26.10.0，Connector/J 26.10.0 | 必须按[建库步骤](database.md)启用 `innodb_native_foreign_keys=ON`。Flyway V1 至 V3 |
| 后端 | [JDK 27](https://adoptium.net/temurin/releases/?version=27)（Temurin 27.0.1.1+4），[Maven](https://maven.apache.org/download.cgi) 3.10.3，Wrapper 3.4.0 | 使用仓库的 `mvnw` 或 `mvnw.cmd` |
| 框架 | [Spring Boot](https://spring.io/projects/spring-boot) 4.2.1，Hibernate ORM 7.4.18.Final，Flyway 13.15.0，Jackson 3.3.1 | Jackson 使用共享的 `jackson-annotations` 2.23。Flyway 仍提示 MySQL 26.10 高于其验证版本 9.4，部署前在专用库实测首次建库、复启、外键及业务回读 |
| Web | [Node.js](https://nodejs.org/en/download/current) 26.15.1，npm 12.2.3，Vue 3.5.48，Router 5.7.7，Pinia 4.1.1，Vite 8.4.6 | `npm ci` 严格检查引擎与同伴依赖，锁文件固定具体版本 |
| 测试与媒体 | Vitest 5.1.2，Playwright 1.66.1，[FFmpeg](https://www.gyan.dev/ffmpeg/builds/) 9.1 | Chromium 使用 Playwright 配套版本。Edge 复核可通过 `E2E_EDGE_EXECUTABLE_PATH` 指定独立稳定版的绝对路径，未设置时使用系统 Edge。确保 `ffmpeg` 和 `mysql` 在执行测试的 PATH 中 |

## 安装和验证

在仓库根目录运行以下 PowerShell 命令。

```powershell
Push-Location frontend
npm ci
npm run typecheck
npm run lint
npm run format:check
npm run test:unit
npm run build
npx playwright install chromium
Pop-Location
```

本地应用的必需配置及启动命令见[数据库说明](database.md)。浏览器回归按[桌面回归步骤](README.md)配置独立实例。在确认仅连接可重建的测试库后，在 `backend` 执行 `.\mvnw.cmd clean verify`。安装与测试的数据库账户和目录应相互独立。

## TypeScript 版本

仍使用 TypeScript 6.0.3。TypeScript 7.1.2 与当前 [typescript-eslint](https://typescript-eslint.io/users/dependency-versions/) 8.77.0 要求的 `<6.1.0`、[vue-tsc](https://github.com/vuejs/language-tools/issues/5381) 3.4.5 引入的 `@volar/typescript` 要求的 `<7` 冲突。待两个工具均正式支持后一起升级，重新运行严格安装、Vue 类型检查、静态检查、构建和桌面回归。保留锁文件中由上游限定的嵌套依赖，不使用 `--force` 或 `--legacy-peer-deps`。

## 同一次更新的客户端和服务端

写入学习内容、练习进度和 AI 配置时，客户端携带读取时获得的版本。一次应用到多个功能时，每个将变更的目标都需要提供版本。发布时同步切换前后端。已有页面遇到版本冲突时先刷新数据、确认最新内容，再提交修改。
