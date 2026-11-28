package com.example.aichinese.service.account;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import lombok.RequiredArgsConstructor;

/**
 * Compatibility cleanup for {@code student_profiles.school_name}, an unmapped legacy column that may still exist on
 * databases upgraded from an earlier schema prior to consolidation into {@code V1__consolidated_schema.sql}. When a
 * student deletes their account, their retained school name is cleared if the column is present.
 */
@Component
@RequiredArgsConstructor
public class RetainedSchoolNames {

    private final JdbcTemplate jdbcTemplate;

    /** Clears the school name of the account's student profile, where the column still exists. */
    public void clear(Long userId) {
        if (columnExists()) {
            jdbcTemplate.update("update student_profiles set school_name = null where user_id = ?", userId);
        }
    }

    private boolean columnExists() {
        Integer columns = jdbcTemplate.queryForObject("""
                select count(*) from information_schema.columns
                where table_schema = database() and table_name = 'student_profiles' and column_name = 'school_name'
                """, Integer.class);
        return columns != null && columns > 0;
    }
}
