# MandarinSpark 桌面回归测试

安装时先核对[当前运行版本](toolchain.md)和[数据库要求](database.md)。

## 复现桌面验证

使用新建、可随时清空的本机 MySQL 实例和仅供测试使用的账号。严禁指向开发、生产或已有业务数据。演示服务每次启动会重建 `ai_chinese_learning_e2e`。初装课程组另用新建空库 `ai_chinese_learning_e2e_library`，执行后保留其状态。后端集成测试使用 `ai_chinese_learning_test`，还会删除并重建加后缀 `_schema_check`、`_reset_check` 和 `_guard_check` 的三个临时库。确保这些库仅限本次验证，调用账号拥有必要的测试库权限，并可读取 `performance_schema.data_locks`（后端并发测试据此确认锁等待）。各组使用单工作进程按顺序执行。

使用[当前工具链](toolchain.md)和打开 InnoDB 原生外键检查的 MySQL 26.10。准备好前端依赖和 Chromium 后，从仓库根目录运行。Edge 复核还需安装 Microsoft Edge。回环端口 5185、8185、25285 和 25816 需空闲。

先通过专用进程环境设置 `DB_HOST=127.0.0.1`、`DB_PORT`、`DB_USERNAME`、`DB_PASSWORD` 及 `MS_TEST_DATADIR`。最后一项应为本机测试实例实际使用的绝对数据目录。验证脚本会和 MySQL 返回的目录核对。选用新的输出目录，避免覆盖以往结果。

```powershell
node audit/run-desktop.cjs --list
$run = Join-Path $env:TEMP ("mandarinspark-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $run | Out-Null
node audit/run-desktop.cjs --disposable-datadir $env:MS_TEST_DATADIR --output (Join-Path $run 'chromium')
node audit/run-desktop.cjs --disposable-datadir $env:MS_TEST_DATADIR --output (Join-Path $run 'edge') --edge desktop
```

- 若只复验已修复的某个范围，可在命令末尾列出配置组，例如 `mail links ai combined`。完整清单由 `--list` 单独核对。不要将不同配置一次性并入同一个演示进程。
- [执行脚本](run-desktop.cjs) 会过滤继承的 Spring、数据源和服务配置，保留上述测试数据库连接参数及可选的 `AI_FFMPEG_PATH`。每组将 `E2E_AUDIT` 设为 1，按配置设置 `E2E_LOCAL_*`，使用独立 `AUDIT_PATH` 和[报告器](reporter.mjs)。选中的每条用例均需实际通过，跳过或未完成视为失败。
- 每个组产生 `.checks.json`，内容是通过的用例数和[约束查询](invariants.sql)的结果。并发组的响应时间写在同名 `.log` 中。运行日志和失败追踪可能含合成测试数据。
- 后端另在 `backend` 下运行 `$env:TEST_DB_NAME='ai_chinese_learning_test'` 和 `.\mvnw.cmd test`。在 `frontend` 下运行 `npm run test:unit -- --maxWorkers=4`、`npm run lint`、`npm run format:check`、`npm run typecheck` 与 `npm run build`。
