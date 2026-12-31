# MandarinSpark 数据库安全、迁移与回退操作手册

适用候选版本为 V7，当前发布工具只接受全新空库、已核准的 V3 和 V4，以及仅复核的 V7。**禁止在生产环境直接替换 JAR。** 旧版服务、备份和监控仍然依赖旧凭据或旧结构。本文中的命令仅用于合成演练或已获批准的隔离目标。生产权限、轮换、迁移、接管和旧实例清理分别需要负责人的明确授权。

## 1　独立复验

在无真实凭据、无业务文件的完整源码副本按 [QA 说明](README.md) 安装工具。仅使用独占回环 MySQL。测试不能接收任意外部数据库或用户提供的转储文件。命令从项目根目录运行。

```sh
python -B qa/check.py server
python -B qa/check.py all
```

前者包含构建、Spring、实际数据库发布器、备份恢复、凭据与 TLS 校验。后者含前者及桌面 Chromium、依赖和发布汇总。排障可在构建同版 JAR 后用 `python -B qa/db_release.py`，或单独执行 `python -B qa/db_restore.py`、`python -B qa/db_custody.py verify`。用例失败应保留脱敏失败类型和步骤，修复后重跑。检查 `qa/results/summary` 的源码指纹、退出码、清理标记和套件清单，禁止以历史报告替代当前版本。桌面场景只能通过 `qa/browser.py` 或检查入口初始化。应用使用运行权限，回拨积分日期等测试造数由临时夹具独立完成。

## 2　责任和权限

| 工作 | 身份与精确范围 | 使用条件 |
| --- | --- | --- |
| 应用和业务定时任务 | ms_app_a 或 ms_app_b，使用 [runtime.acl](../backend/src/main/resources/db/runtime.acl) 的表列白名单 | 不继承角色，不得有结构、账号、全局或转授权限。禁止整库 DML 和自动获得新表授权 |
| 新装 | ms_migrate，[空库清单](../backend/src/main/resources/db/from-0.acl) 对单独空库允许 SELECT、INSERT、UPDATE、CREATE、REFERENCES、INDEX、ALTER | 只有可信 DBA 预建的独立空库。该账号可影响库内结构，交付前必须退役，不得用在已有业务库 |
| 升级 | ms_migrate，[V3](../backend/src/main/resources/db/from-3.acl) 或 [V4](../backend/src/main/resources/db/from-4.acl) 专用清单 | 只在发布窗口启用。可读本库，指定新表 CREATE、必要 INSERT、REFERENCES。历史表只新增记录和 UPDATE(execution_time)，后者用于 MySQL 锁定读。不能改 checksum、成功状态或删除记录 |
| 完成后核对 | ms_migrate 的 [V7 清单](../backend/src/main/resources/db/from-7.acl) 只读 | 以新建的一次性身份执行，禁止复用仍有写入权限的登录 |
| 独立备份 | 独立读取源表的身份 | 限批准的表，或在独立同构测试中用单库 SELECT。只读仍能看到全量业务数据，单独保管和审计 |
| 安全状态快照 | 独立列级读取 | users 的 id、created_at、active、deleted_at、session_version，roles 的 id、name，user_roles 两个关联字段。不读邮箱或凭据 |
| 存储和用量采集 | 独立元数据及指标列权限 | 以当前采集 SQL 验权，不授 PROCESS、凭据表、SQL 文本和写权限。库对象可见性与容量统计均要对账 |
| 恢复 | 独立新空库的 CREATE、REFERENCES、INSERT | 无源库权限，无目标业务读取、修改、删除或 DROP。完成或失败都锁定，另用受控只读身份核验 |
| 日常巡检 | 按人和来源区分，限历史表排名、版本、成功状态 | 见 [巡检与轮换](db_custody.md)，禁止共享管理员密码 |
| 特权维护 | DBA 独立身份及审批工单，每次限时授权 | 负责预建空库、审核对象、创建和退役账号，处理异常。禁止给业务进程发放这类凭据 |

运行清单包含必要的审计匿名化列和隐私事件去关联列。积分流水、已获徽章、AI 使用日志只有读取和新增权限。用户主表禁止物理删除。成本记录需要 DELETE 以执行已存在的 35 天清理，MySQL 表授权不能限制 SQL 行或强制该期限。应用仍需验证调用者、记录归属和业务规则。受保护数据的独立批量清理要另行审批，不得给应用追加管理员权限。

## 3　冻结变更前提

1. 由负责人与 DBA 记录时间窗、迁移起止版本、审批编号、应用和镜像摘要、回退负责人。核对独立存储对象的代次、实际可取性、密钥可用性、最近一次真实恢复证据、账号安全状态增量、上传数据和配置。凭回执或合成备份不能批准线上切换。
2. 只读导出 `SHOW GRANTS` 和角色关系，先脱敏再留证。验证历史表按 installed_rank 严格递增，逐行 SQL、成功标志与校验值匹配。核对 [结构查询](../backend/src/main/resources/db/catalog.sql) 七类元数据。DBA 另查跨库外键、触发器、存储程序、事件、视图和表类型。受限身份无法看见的对象必须单独验证。逐组查外键孤儿、唯一约束与历史数据异常。
3. 镜像使用批准的摘要，查包版本、SQL VERSION()、实际 JAR 内驱动和 Flyway 两个模块。SQL 版本字符串无法区分所有打包修订。要求 InnoDB、utf8mb4、utf8mb4_0900_ai_ci，以及既有字段级区分大小写和 ASCII 规则。保留服务器 UTC 与业务会话 +08:00。核对严格模式、原生外键、外键及唯一检查、partial_revokes=OFF、强制加密、禁用本地文件导入。不要为适配工具改动现有不同设置，应先停步复核。
4. 对旧实例做只读盘点。隔离目标禁止公开访问、连接生产数据库、发信或真实付费调用。数据库无宿主机映射端口，独立内部网络，限制来源到单个实际私网地址。禁止通配符、NAT 混用和动态地址猜测。为持久卷、备份和密钥分别验证加密、恢复及审计。临时目录用受控内存盘，审查上层目录、属主、硬链接、符号链接与挂载来源。
5. 旧、新库同时有写入者时可能产生分叉。没有验证过的最后增量同步和防双写措施时，停止切换。迁移须与备份窗口、其他 DDL 和发版互斥，发布锁不能代替写入协调。切换时若新版本会启用尚未批准的管理员、成本或隐私政策，也必须停止。

## 4　生成、复核和执行

只在受限目录生成无口令的授权候选。SOURCE 为 0、3、4 或 7，须根据核验结果显式指定。各输出目录必须不存在。不要把实际输入、生成文件或账号材料提交 Git。

```sh
umask 077
python -B qa/db_policy.py "$SCHEMA" ms_migrate "$MIGRATION_IP" "$PRIVATE_RUN/release-plan" --source-version "$SOURCE"
python -B qa/db_policy.py "$SCHEMA" "$RUNTIME_SLOT" "$RUNTIME_IP" "$PRIVATE_RUN/runtime-plan"
```

由 DBA 分步核对权限摘要、目标库与来源。口令由可信秘密管理器或 MySQL 的随机口令机制生成，使用至少 32 字符的高熵随机值。新身份先锁定，要求 REQUIRE SSL，使用 caching_sha2_password，不继承其他权限。复核并应用清单后仅在需要时解锁。对库级范围必须审查下划线转义，表级使用实际库名。操作前后核对实际用户、来源、直接授权、角色、代理和活动会话，不能仅凭脚本完成判断。

迁移用独立非 Web 进程。只读挂载私有目录，含 `host`、`port`、`schema`、`from`、`password` 五个无尾部换行文件。目录 0700、文件 0600 或更窄，由非 root 运行 UID 所有。凭据、备份和应用目录绝不共用。证书用经带外核实的 CA 公有信任库，SAN 匹配目标主机。仅为该进程设置 Java 信任，不影响其他 API。

```sh
java -Djavax.net.ssl.trustStore="$RELEASE_CA_JKS" -Djavax.net.ssl.trustStoreType=JKS -jar "$REVIEWED_JAR" --database-migrate "$RELEASE_DIR"
```

校验非零退出、锁占用、结构差异或历史异常均阻止发版。只有退出码 0 且输出 `Database release validated`，并经独立复核才可继续。释放并锁定迁移身份，核对存量连接为零，撤销权限，销毁临时挂载。禁止把迁移账号传给 API。

运行端只读挂载 `DB_CREDENTIALS_DIR`，内含 `spring.datasource.username` 和 `spring.datasource.password` 两个文件。`DB_CA_STORE` 指向单独只读公有 JKS。设置审核后的 DB_HOST、DB_PORT、DB_NAME 和生产 profile。不得在 Compose 环境、启动参数、镜像层、日志或工单中携带数据库密码。生产依赖 [Spring 配置树](https://docs.spring.io/spring-boot/reference/features/external-config.html) 和 [Connector/J 身份校验](https://dev.mysql.com/doc/connector-j/en/connector-j-reference-using-ssl.html)。检查容器最终配置，不能遗留旧的 MySQL 初始化变量或额外凭据文件。先验证新挂载、上传卷、原业务设置及配套备份工具，再启动候选。

## 5　验收与失败处理

- 启动前核实应用的实际授权逐表匹配。启动后确认身份、TLS、JPA validate、无待执行迁移，重启后校验账号、角色、课程、积分、成本、权限和迁移行数。用合成账号复验后台管理、登录、会话撤销、学习和定时任务。执行新库的备份、独立恢复、安全状态回放和监控验收。
- 若无法连接，先查证书名称、有效期、JKS 签发链、挂载 UID、内网源 IP、锁状态。不要退回 REQUIRED 或切换超级账号。权限不匹配时比对实际 SHOW GRANTS、角色和 ACL，复现具体 SQL，确认业务必要后才按表列修订清单并复测。
- 未执行 DDL 前失败，停止新候选，冻结证据，保持旧服务。若已执行 DDL，MySQL 的[隐式提交](https://dev.mysql.com/doc/refman/9.7/en/implicit-commit.html)可能留下部分结构。隔离失败库、锁定作业身份、保留失败历史。禁止自动 repair、baseline、clean、改历史、删表、跳过校验或在失败库反复重试。
- 由 DBA 核准在全新隔离目标恢复最后已验证的独立备份，按 [逻辑恢复说明](db_restore.md) 核对父子依赖、行、索引、生成列及约束。升级前先核对原版本和安全状态。V5、V6、未知分支或半迁移状态没有直接放行路径。准备单独的前向修复并重做完整演练。
- 旧实例仍是唯一写入源时才能保留原路由。切换后已有新写入时，禁止盲目切回旧数据。先隔离写入、保护变更、确定数据损失边界，完成经批准的增量回放或对账，验证管理员和用户会话，再由负责人批准接管。绝不通过覆盖原卷或原备份回退。

## 6　例行运维和后续版本

- 每日核对备份和安全状态回执、作业结果及异常拒绝。每次权限变更及定期复核账号来源、TLS、权限差异、异常角色和存量连接。启动校验无法检测所有启动后的即时提权，需用外部审阅记录弥补。
- 轮换按 A/B 进行。使用新身份和随机凭据，重新回读授权并试连。新池接管后停止旧池新增请求，等待事务结束，锁定旧身份、核实无存量连接，再撤权和清理旧材料。锁定不保证中断已有会话。泄露时先隔离、授权后精确清退受影响连接，不可把旧泄露凭据用作回退。CA 轮换先部署双信任，再换服务端密钥和证书，最后移除旧 CA，必须实测旧链失效。
- 记录审批编号、操作者代号、时间、目标别名、前后结构摘要和授权摘要、镜像与 JAR 摘要、Flyway 起止版本、备份代次、验证结果和负责人。失败只记录阶段和脱敏原因，禁止保存原始 SQL 数据、密码或用户资料。历史表只覆盖迁移，不能替代独立的 DBA 审计。按组织批准的保存策略归档。
- 新版本只新增迁移，先审历史兼容、约束和锁时间，再用同版本空库及支持的旧版副本执行。同步更新 [校验依据](../backend/src/main/java/com/example/aichinese/config/DatabaseRelease.java)、白名单、备份清单、恢复工具、版本门槛及 CI。严禁用未知生产结构的摘要直接覆盖允许值。单独审阅 [Redgate 验证范围](https://documentation.red-gate.com/flyway/reference/database-driver-reference/mysql)、[Flyway 校验规则](https://documentation.red-gate.com/flyway/reference/commands/validate)、[Connector/J 兼容范围](https://dev.mysql.com/doc/connector-j/en/connector-j-versions.html) 和 [MySQL 授权语义](https://dev.mysql.com/doc/refman/9.7/en/grant.html)。每次升级同步测试源与目标镜像、相同授权、时区、数据恢复和业务兼容。禁止只为消除警告切换数据库版本。
