package com.example.aichinese.observability;

import org.hibernate.SessionEventListener;

/** One per Hibernate session. Records execution completion, never SQL text or arguments. */
public final class DatabaseEvents implements SessionEventListener {
    private static final long serialVersionUID = 1L;
    private transient long start;
    @Override public void jdbcExecuteStatementStart() { start = System.nanoTime(); }
    @Override public void jdbcExecuteBatchStart() { jdbcExecuteStatementStart(); }
    @Override public void jdbcExecuteBatchEnd() { jdbcExecuteStatementEnd(); }

    @Override
    public void jdbcExecuteStatementEnd() {
        long elapsed = System.nanoTime() - start;
        Signals.record("db_statement", elapsed, "completed");
        if (elapsed >= 1_000_000_000L) Signals.record("db_slow", elapsed, "completed");
    }

    @Override
    public void transactionCompletion(boolean committed) {
        Signals.record("transaction", 0, committed ? "ok" : "rollback");
    }
}
