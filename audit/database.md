# MandarinSpark 数据库

建库和升级都由 Flyway 按顺序执行[迁移脚本](../backend/src/main/resources/db/migration/)。使用 MySQL 26.10.x、InnoDB 和 `utf8mb4_0900_ai_ci`。

| 版本 | 内容 |
| --- | --- |
| V1 | 已发布的基线，包含全部业务表 |
| V2 | 为过期记录清理和常用查询增加索引，删除两个无查询使用的索引，以及 `badges.icon_key`、`badges.active`、`learning_plans.head_start` 三列 |
| V3 | 更正已安装的内置学习文本。逐条匹配原文，管理员改过的文字保持不变 |

Flyway 管理结构，Hibernate 以 `validate` 校验实体。应用初始化程序负责角色、设置、内置学习内容及本地课程库。

## 服务器要求

使用[工具链表](toolchain.md)中的 MySQL 发行包，新建数据目录。启动服务时使用 `--innodb-native-foreign-keys=ON`。如果服务会读取配置文件，可在 `[mysqld]` 节设置 `innodb_native_foreign_keys=ON`。命令行使用 `--no-defaults` 时，必须显式传递启动参数。

本项目在 MySQL 26.10.0 的默认模式下重现了子表更新接受不存在的父键的情况。项目要求使用 [InnoDB 原生外键检查](https://dev.mysql.com/doc/refman/26.10/en/innodb-parameters.html#sysvar_innodb_native_foreign_keys)。全局和连接的 `foreign_key_checks`、`unique_checks` 均须开启。应用在迁移或清空专用测试库前检查这些设置。更改检查模式前备份，在空库建表后按顺序导入并校验现有数据。仅启用检查无法追溯发现所有旧孤儿记录。

## 首次安装

1. 在新环境创建空数据库，向应用账户授予该库所需的建表、索引、外键及业务读写权限。以下示例只供首次安装使用。已有同名库时先核对版本。

   ```sql
   CREATE DATABASE ai_chinese_learning
     CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
   ```

2. 按[应用配置](../backend/src/main/resources/application.yml)设置 `DB_HOST`、`DB_PORT`、`DB_NAME`、`DB_USERNAME` 和 `DB_PASSWORD`。本地默认端口为 3307。新安装如需首位管理员，同时提供 `DEFAULT_ADMIN_EMAIL` 和 `DEFAULT_ADMIN_PASSWORD`。密钥和密码保存在私有配置或进程环境中。
3. 在 `backend` 目录使用 JDK 27 执行以下 PowerShell 命令。此处只构建本地运行包，测试需要另外指定隔离库。

   ```powershell
   .\mvnw.cmd clean package -DskipTests
   java -jar target/mandarinspark.jar --spring.profiles.active=local
   ```

4. 等待初始化完成，检查 `http://127.0.0.1:8081/api/v1/health` 及下方 SQL。再次启动应通过校验且不重复执行建表脚本。已建好的日常库可将应用账户收紧到本库的 `SELECT`、`INSERT`、`UPDATE`、`DELETE`。建表和后续结构变更使用独立授权的迁移账户，见下方[升级已有安装](#升级已有安装)。测试库重建另需相应 DDL 权限。

## 升级已有安装

适用于已在 MySQL 26.10.x 上运行、迁移历史停在 V1 的安装。

1. 停止应用，备份数据库、配置和配套运行包，确认可恢复。V2 会删除三列，MySQL 无法回滚结构变更，回退只能恢复备份。
2. 用具有本库结构变更权限的账户启动一次新版本，V2 和 V3 随启动自动执行。应用账户只有读写权限时，仅为这次启动提供迁移账户：

   ```powershell
   $env:SPRING_FLYWAY_USER = '<迁移账户>'
   $env:SPRING_FLYWAY_PASSWORD = '<迁移账户密码>'
   ```

3. 按[只读核验](#只读核验)检查，再清除这两个变量，以应用账户正常启动。

有待执行的迁移而账户无权变更结构时，应用会在写入迁移历史之前停止启动，数据库保持原样。

## 更换数据库引擎

从其他 MySQL 版本迁入时采用[逻辑迁移](https://dev.mysql.com/doc/refman/26.10/en/upgrade-paths.html)。服务仅支持上述版本，禁止让新引擎直接打开旧数据目录。

- 暂停写入，备份原数据库、配置和配套运行包，确认可恢复。先在新实例用与旧库相同的 Flyway 版本建空表，数据核对后再按上一节升级。仅复制业务数据，保留主键、外键和自增位置，生成列由新实例计算。新库自行生成迁移历史。需要从零开始时直接初始化空库。
- 对照表定义和逐行数据，确认没有跨库外键及孤立记录。冷重启后重新核验，再切换应用和数据库。自动增长值应在启动应用前对比。初始化程序用唯一行串行加锁，重复键更新可能消耗编号，不会新增业务行。
- 保留回退副本，直至重启和业务回读通过。回退时恢复配套的应用与数据库，避免同时写入。切换后已有新写入时，回退前还需对账。
- 不要手动改写 `flyway_schema_history` 或用 `repair` 掩盖脚本差异。已发布的基线保持不变，以后的结构变更使用新的版本化迁移。

## 只读核验

先确认当前连接的实例和库名，再核对迁移历史与外键。

```sql
SELECT DATABASE(), @@port, @@version, @@global.innodb_native_foreign_keys,
       @@global.foreign_key_checks, @@session.foreign_key_checks,
       @@global.unique_checks, @@session.unique_checks;

SELECT installed_rank, version, type, script, checksum, success
FROM flyway_schema_history ORDER BY installed_rank;

SELECT COUNT(*) AS business_tables
FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'
  AND table_name <> 'flyway_schema_history';

SELECT COUNT(*) AS foreign_keys,
       SUM(referenced_table_schema <> DATABASE()) AS cross_schema
FROM information_schema.key_column_usage
WHERE table_schema = DATABASE() AND referenced_table_name IS NOT NULL;

SELECT COUNT(*) AS inconsistent_notifications
FROM notifications
WHERE (notification_status = 'READ') <> (read_at IS NOT NULL)
   OR (read_undoable AND notification_status <> 'READ');
```

本版预期以上 5 个检查开关均为 1，三条成功的迁移记录（V1、V2、V3 的校验和依次为 `40307222`、`-712296392`、`-85375981`），67 张业务表、83 个外键，跨库引用和通知冲突均为零。进一步运行[业务一致性查询](invariants.sql)。[迁移集成测试](../backend/src/test/java/com/example/aichinese/MySqlMigrationSmokeTests.java)在独立库核对首次迁移、从 V1 升级、再次迁移、中文字符、通知状态和其他约束。

**环境隔离**　`demo` 和 `test` 启动会重建各自的数据库。它们和浏览器回归必须使用专用测试环境。日常库与演示库、测试库使用同一套建表定义，各自的数据互相独立。
