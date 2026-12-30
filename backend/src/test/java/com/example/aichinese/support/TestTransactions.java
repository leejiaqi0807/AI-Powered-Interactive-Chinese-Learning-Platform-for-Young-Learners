package com.example.aichinese.support;

import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

/** In-memory transaction lifecycle (commit, rollback, TransactionSynchronization) without a database behind it. */
public final class TestTransactions {

    private TestTransactions() {
    }

    public static TransactionTemplate synchronizingTemplate() {
        return new TransactionTemplate(manager());
    }

    public static PlatformTransactionManager manager() {
        return new AbstractPlatformTransactionManager() {
            @Override
            protected Object doGetTransaction() {
                return new Object();
            }

            @Override
            protected void doBegin(Object transaction, TransactionDefinition definition) {
            }

            @Override
            protected void doCommit(DefaultTransactionStatus status) {
            }

            @Override
            protected void doRollback(DefaultTransactionStatus status) {
            }
        };
    }
}
