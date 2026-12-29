# V3 旧库升级核查

适用于尚未运行 V3、从 V1 或 V2 升级且可能改写过内置课程的数据库。新建空库先执行迁移再写入种子，当前种子已使用修正文案。

[V3](../backend/src/main/resources/db/migration/V3__correct_supplied_texts.sql) 依赖列的文本比较规则和部分相邻选项来识别出厂内容。[V1](../backend/src/main/resources/db/migration/V1__schema.sql) 的这些列使用 `utf8mb4_0900_ai_ci`。在本次独立 MySQL 上，`Invoice` 与 `invoice`、`minzi` 与 `mǐnzì` 在此规则下的比较均返回 1。管理员自定义内容也可能命中。选项的 `REPLACE` 对大小写敏感，因此还需要核对答案和选项是否一起改变。

本次保留了已发布的迁移。修改原文件会影响已执行版本的 Flyway 校验。未读取用户数据库，无法判断任何特定旧库是否包含自定义行。没有原始记录时，无法推断当时的措辞。

## 升级前的只读检查

在独立的升级前备份副本中使用 UTF-8 连接。下列查询按原更新条件保留所有候选行，各行给出表名和主键。命中可能是原始教材，也可能是自定义内容。逐项对照备份确认来源，尤其检查 `choices`、`answer` 和相关多选项。保留完整备份，并在副本执行升级后再对照这些主键。对已升级的库，请对照升级前的备份，当前结果为空无法证明过去没有命中。

```sql
SELECT 'learn_questions' AS table_name, id FROM learn_questions
WHERE question_kind = 'MEANING' AND hanzi = '可以' AND answer = 'may, can'
UNION ALL
SELECT 'learning_mistakes', id FROM learning_mistakes
WHERE mistake_source = 'LEARN' AND question_kind = 'MEANING' AND hanzi = '可以' AND answer = 'may, can'
UNION ALL
SELECT 'matching_game_items', a.id FROM matching_game_items a
WHERE a.left_text = '发票' AND a.right_text = 'invoice'
  AND EXISTS (SELECT 1 FROM matching_game_items b WHERE b.matching_game_id = a.matching_game_id
              AND b.left_text = '停车' AND b.right_text = 'stop the car')
UNION ALL
SELECT 'quiz_options', a.id FROM quiz_options a
WHERE a.option_text = 'invoice'
  AND EXISTS (SELECT 1 FROM quiz_options b WHERE b.question_id = a.question_id
              AND b.option_text = 'stop the car')
UNION ALL
SELECT 'quiz_questions', id FROM quiz_questions
WHERE question_type = 'CHOOSE_PINYIN' AND explanation = '发票 (fāpiào) — invoice'
UNION ALL
SELECT 'level_check_options', id FROM level_check_options
WHERE option_text = 'mǐnzì' AND explanation = 'Check the tones: míng, then a light zi';
```

本次在隔离的演示库中以只读事务执行此查询，三条迁移均已应用，返回 0 个候选行。旧版示例数据的实际升级验证见 [MySqlMigrationSmokeTests](../backend/src/test/java/com/example/aichinese/MySqlMigrationSmokeTests.java)。本次没有修改数据库迁移、表结构或历史用户数据。
