# MySQL 巡检身份、凭据交接及 TLS 轮换

## 隔离验收

从仓库根目录运行 `python -B qa/db_custody.py verify`。依赖 [QA 环境](README.md)、MySQL 命令行客户端和同版服务器、OpenSSL、JDK 的 keytool。使用独占测试机或可信的单用户运行器。脚本仅连接本机回环、随机端口、新建数据目录中的临时实例，不接受外部连接地址或已存在的数据目录。测试中出现的 DBA、CA 签名私钥和控制账号只在合成环境有效。结束后核实目录清理，退出码 0 且结果含 `result=passed`、`lab_removed=true` 才算通过。记录 MySQL 版本、协商协议、时间、事件、允许或拒绝和数值错误码。预期拒绝也是必须通过的断言。

* 使用合成迁移记录和用户行检验权限。列级读允许，越列、用户表、系统表、修改、DDL、再次授权均拒绝。前后复核数据与表数量。应用、迁移及[备份恢复](db_restore.md)身份另有独立验证。
* 在初始化的合成库中先使用新生成的 CA 校验链，签发匹配回环地址的服务端证书后切换至 `VERIFY_IDENTITY`。分别验证账号要求 SSL 和全局限制明文 TCP。错误 CA、可信 CA 但名称不匹配均须拒绝。仅在该隔离库中用仅校验链的连接作对照并恢复正确证书。
* 生成两份独立凭据，验证锁定、启用、交接、旧身份失效、存量连接排空与角色移除。同时更换 CA、服务端证书和私钥，验证双 CA 过渡、新旧单 CA 的正反向连接结果以及存量连接连续性。
* 仅在临时实例短暂启用表形式的查询日志。在内存中检查临时 A/B 密码、撤销用随机密码、对照账号密码未明文出现在所查查询记录、初始化日志或事件列表。该结果不能证明其他驱动、备份、审计插件或宿主系统永远不记录秘密。不要在生产照搬日志开关。参考 [MySQL 密码日志说明](https://dev.mysql.com/doc/refman/26.10/en/password-logging.html)。

## 正式变更前的分工

以下为需先获批的操作流程。工具的 `prepare`、`audit`、`truststore`、`trust-bundle` 均离线工作。由授权 DBA 独立执行审批通过的步骤，不在 CI 连接正式数据库。执行前确认实例标识、MySQL 版本、业务库名、允许来源、受权人、变更号、维护窗口、备份可恢复性及不依赖拟轮换身份的紧急管理入口。确认可无中断回退后才能切换。出错立即停步，核对已生效的 DDL，勿整包重放或依赖事务回滚。

| 主体 | 职责与限制 |
| --- | --- |
| 个人巡检 | 一人一代号，独立凭据和来源。仅可读目标库 `flyway_schema_history` 的 `installed_rank`、`version`、`success`。禁止借用为应用、迁移、备份或 DBA |
| 配置及审核者 | 通过受控运维通道分步建号、读回、批准启用和撤销。只分配执行该步骤所需的权限。审核者查看脱敏结果，不向巡检人授予系统表权限 |
| 应用、迁移、备份、恢复 | 分开命名、授权、挂载与轮换。每个进程只读取自身凭据。特权作业完成即关闭其访问。运行中 API 不持有 DBA、迁移、备份或其他人的口令 |
| 签发人 | 离线保管 CA 私钥。MySQL 持有匹配的服务端私钥。客户端只信任批准的公有证书。数据库地址和证书名称必须匹配 |

### 离线准备

在受保护的 POSIX 主机用临时内存文件系统的私有目录，禁止命令回显、终端录屏、调试转储、SQL 跟踪和自动同步。Windows 仅允许隔离测试，正式凭据导出会拒绝。`PRIVATE_RUN` 须为预先核实的绝对路径，当前用户独占、无软链接、在仓库和备份范围外。`SCHEMA` 用小写业务库名，`OP` 用 3 至 14 位小写字母代号，`SOURCE_IP` 为核准且 MySQL 实际看到的单个内网 IPv4。若存在 NAT 共享地址或容器 IP 漂移，先建立稳定、隔离的来源，不要改成通配符。回环仅用于同机受控运维。

```bash
set -euo pipefail
set +x
umask 077
VAULT_A=$(mktemp -d "${PRIVATE_RUN:?}/db-review-a.XXXXXXXX")
python -B qa/db_custody.py prepare "$VAULT_A" "${SCHEMA:?}" "${OP:?}" "${SOURCE_IP:?}" a
```

工具独占新文件并要求属主私有权限。每次生成独立随机口令。`prepare.sql`、`retire.sql` 和 `client.cnf` 内含明文秘密，禁止预览、粘贴、通过命令行或环境变量传递口令、提交、上传或写入普通日志。只通过批准的凭据库把当前 `client.cnf` 交给对应巡检人。退役脚本由 DBA 单独封存，限制解密权限。执行后移除临时副本和旧凭据版本。若中途出错，隔离整个临时目录并按秘密材料处理。禁止把生产密钥或运行数据送入 QA。

### 分步启用与读回

以下示例使用 Bash。`DBA_CNF` 为已批准、只读、独立的客户端凭据文件，`DB_HOST` 为已核实的内网证书名称，`CA` 仅含批准的公有根证书。校验非默认端口、客户端选项文件及 ACL，确保没有额外参数、命令或插件。不要用 `--force`、`--verbose` 或把错误流上传至外部。MySQL 可能另读登录路径，故同时指定 [--no-login-paths](https://dev.mysql.com/doc/refman/26.7/en/option-file-options.html)。

```bash
db_review_client() {
  mysql --defaults-file="$1" --no-login-paths --protocol=TCP \
    --host="${DB_HOST:?}" --port="${DB_PORT:?}" --ssl-mode=VERIFY_IDENTITY \
    --ssl-ca="${CA:?}" --local-infile=OFF --skip-reconnect --connect-timeout=5 -BN
}
review_access() {
  db_review_client "${DBA_CNF:?}" < "$1/inspect.sql" |
    python -B qa/db_custody.py audit "$SCHEMA" "$OP" "$SOURCE_IP" "$2" "$3"
}
```

1. 由 DBA 预查身份和角色冲突。仅首次创建个人角色时执行 `db_review_client "$DBA_CNF" < "$VAULT_A/role.sql"`。角色名为 `ms_review_<代号>@localhost`，角色保持锁定。若已有同名角色，须先准确核对来源和权限。
2. 执行 `db_review_client "$DBA_CNF" < "$VAULT_A/prepare.sql"`。登录名为 `ms_check_<代号>_a`，限定来源、要求 SSL、最多两个并发连接、初始锁定。立即执行 `review_access "$VAULT_A" a locked`。审计比对角色和有效授权、账号锁定标志、SSL、并发数、默认角色、无额外强制角色、角色锁定及同名登录唯一。任何未预期权限或输出格式变化均阻止放行。参考 [MySQL 角色](https://dev.mysql.com/doc/refman/26.10/en/roles.html)。
3. 核对通过并批准后执行 `db_review_client "$DBA_CNF" < "$VAULT_A/enable.sql"` 和 `review_access "$VAULT_A" a enabled`。巡检人在批准来源执行 `db_review_client "$VAULT_A/client.cnf" < "$VAULT_A/probe.sql"`，其中路径改为个人受限副本。确认 TLS 1.2 或 1.3，并核对最新成功迁移与本次发布清单。无需传送个人信息或全库查询结果。失败立即锁定新身份，保留已验证旧通道，排查权限、证书、来源与版本。
4. 日常及人员交接时重复读回。巡检人离岗、新设备、凭据疑似泄露、角色变更或到达批准轮换日期时发起轮换。受控台账仅记录变更号、个人代号、审批者、槽位、时间、结果和脱敏错误码。设置负责人和到期复查提醒。脚本不会代替审批、凭据库、自动到期或持续数据库审计。

### 轮换与退役

为同一巡检人在另一空目录重新执行准备，槽位用 `b`。不要重复创建角色。从第 2 步起把目录和槽位改为 B，对新连接做完整读回。变更人员时建立不同代号及角色。切换前若 B 失败，退回 A 并关闭 B。正式退役前确保替代通道可用。

先让 A 停止发起请求，等待事务结束。获准后执行 `db_review_client "$DBA_CNF" < "$VAULT_A/retire.sql"`，更换为新的随机密码、锁定旧账号、移除默认角色并撤销角色。DBA 单独核实旧账号已锁、无残留授权或默认角色、相关存量会话数归零，再次验证 B。退役账号没有原角色，不能再用启用前的 `inspect.sql` 作为退役凭证。锁定只约束新登录，见 [MySQL 账号锁定](https://dev.mysql.com/doc/refman/26.10/en/account-locking.html)。如必须中止存量会话，先获授权，核对精确连接 ID、账号、来源、事务及影响，严禁按模糊条件批量终止。测试中只断开本次主动创建的合成连接。

退役后禁止恢复原口令、重复运行启用脚本或自动删除账号。如需重新分配已占用的槽位，单独审批旧身份归档和再建，执行完整验证。紧急泄露时优先隔离受影响身份和客户端，保留独立 DBA 通道，排查授权、活跃事务、异常访问与备份中的残留，轮换相关秘密并按事件流程复核。应用账号需按实际权限模板独立轮换并验证连接池、事务和业务健康，不能直接复用巡检角色。

## 证书与客户端信任变更

优先使用服务独立信任库。禁用明文 TCP 前逐一验证应用、迁移、健康检查、监控、备份、恢复及临时作业的全新连接。Unix 套接字另按宿主机权限审查。用受控证书渠道独立比对根证书 SHA-256 指纹、签发链、起止日期、服务端用途及 SAN，检查服务端证书和私钥配对。公有 CA 也必须防篡改，由部署者拥有，客户端只读。私钥仅服务端可读。分别记录证书负责人、到期日和轮换演练日期。

```bash
python -B qa/db_custody.py trust-bundle "$CURRENT_ROOT" "$NEXT_ROOT" "$COMBINED"
python -B qa/db_custody.py truststore "$DUAL_JKS" "$CURRENT_ROOT" "$NEXT_ROOT"
python -B qa/db_custody.py truststore "$NEXT_JKS" "$NEXT_ROOT"
```

输入每个文件仅一个 PEM 根证书，输出须为新路径。工具规范化证书边界，避免尾部空字节遮蔽后一个证书。`trust-bundle` 做格式检查，`truststore` 另用 OpenSSL 检查 CA 属性和有效性并用 keytool 导入和复查别名。工具不能替代带外指纹确认。JKS 只含公有证书，生成时使用一次性进程内环境口令，消费端不依赖该口令，必须依靠文件写权限隔离和外部完整性核验。

* MySQL CLI 要求 `--ssl-mode=VERIFY_IDENTITY` 和批准的 CA，参阅 [MySQL 加密连接](https://dev.mysql.com/doc/refman/26.10/en/using-encrypted-connections.html)。生产禁止使用自动生成而名称不匹配的证书。服务端 `REQUIRE SSL` 和 `require_secure_transport` 无法替代客户端名称验证。
* Connector/J 显式设置 `sslMode=VERIFY_IDENTITY`、`allowPublicKeyRetrieval=false`、`fallbackToSystemTrustStore=false`、`trustCertificateKeyStoreType=JKS` 和 `trustCertificateKeyStoreUrl`。JKS 使用服务内可读文件 URI，拼入 JDBC URL 时按参数编码。凭据单独提供，绝不放入 URL。测试辅助器的 `tls.java_env` 只用于隔离 JVM，不改生产 JVM 全局信任，避免影响其他 HTTPS 调用。参阅 [Connector/J 安全配置](https://dev.mysql.com/doc/connector-j/en/connector-j-connp-props-security.html)。
* 先让每个服务同时信任新旧 CA，证明连接旧服务端成功。审批后分发匹配的新密钥、证书和 CA，核实挂载文件实际可见。仅在具备回退条件且版本支持时按 [MySQL TLS 热重载规则](https://dev.mysql.com/doc/refman/26.10/en/alter-instance.html) 执行 `ALTER INSTANCE RELOAD TLS`。验证新物理连接、服务端实际证书与业务读写健康。旧连接仍可用不能证明新连接正常。等待连接池轮换和长周期任务验证，逐服务切到仅信任新 CA 后复核。错误名称、明文及旧 CA 拒绝测试限隔离环境。
* 若重载或新连接异常，停止移除旧信任。保留双 CA，按审批恢复匹配的旧证书、私钥和 CA，再次重载并验证新连接。若旧 CA 或私钥已泄露，不允许回退到受损身份，走隔离与紧急重签流程。切换完成后清理旧挂载及临时秘密，检查备份恢复所需的证书更新路径。禁止把离线签发私钥打入数据库镜像或普通业务备份。
