SELECT 'tables', SHA2(CAST(JSON_ARRAY(table_name,table_type,engine,table_collation) AS CHAR CHARACTER SET utf8mb4),256) FROM information_schema.tables WHERE table_schema=DATABASE()
UNION ALL
SELECT 'columns', SHA2(CAST(JSON_ARRAY(table_name,ordinal_position,column_name,column_type,is_nullable,column_default,extra,generation_expression,character_set_name,collation_name) AS CHAR CHARACTER SET utf8mb4),256) FROM information_schema.columns WHERE table_schema=DATABASE()
UNION ALL
SELECT 'statistics', SHA2(CAST(JSON_ARRAY(table_name,index_name,seq_in_index,column_name,non_unique,sub_part,collation,index_type,is_visible,expression) AS CHAR CHARACTER SET utf8mb4),256) FROM information_schema.statistics WHERE table_schema=DATABASE()
UNION ALL
SELECT 'table_constraints', SHA2(CAST(JSON_ARRAY(table_name,constraint_name,constraint_type,enforced) AS CHAR CHARACTER SET utf8mb4),256) FROM information_schema.table_constraints WHERE table_schema=DATABASE()
UNION ALL
SELECT 'key_column_usage', SHA2(CAST(JSON_ARRAY(table_name,constraint_name,column_name,ordinal_position,position_in_unique_constraint,referenced_table_name,referenced_column_name,if(referenced_table_schema=database(),1,0)) AS CHAR CHARACTER SET utf8mb4),256) FROM information_schema.key_column_usage WHERE table_schema=DATABASE()
UNION ALL
SELECT 'referential_constraints', SHA2(CAST(JSON_ARRAY(table_name,constraint_name,update_rule,delete_rule,unique_constraint_name,referenced_table_name) AS CHAR CHARACTER SET utf8mb4),256) FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE()
UNION ALL
SELECT 'check_constraints', SHA2(CAST(JSON_ARRAY(constraint_name,check_clause) AS CHAR CHARACTER SET utf8mb4),256) FROM information_schema.check_constraints WHERE constraint_schema=DATABASE()
ORDER BY 1,2
