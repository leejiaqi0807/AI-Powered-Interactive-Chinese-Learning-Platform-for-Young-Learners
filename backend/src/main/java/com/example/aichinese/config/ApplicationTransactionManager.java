package com.example.aichinese.config;

import java.util.ArrayList;
import java.util.List;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.transaction.TransactionManagerCustomizers;
import org.springframework.orm.jpa.JpaTransactionManager;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import com.example.aichinese.util.AfterCommit;

/**
 * Spring runs completion hooks while JPA still holds the connection. If every request needs a second
 * one to deliver notifications or audit rows, the pool stalls. Release the first one before delivery.
 */
@Component("transactionManager")
class ApplicationTransactionManager extends JpaTransactionManager {

    ApplicationTransactionManager(ObjectProvider<TransactionManagerCustomizers> customizers) {
        customizers.ifAvailable(settings -> settings.customize(this));
    }

    @Override
    protected void doCommit(DefaultTransactionStatus status) {
        super.doCommit(status);
        deferDatabaseWork(status, TransactionSynchronization.STATUS_COMMITTED);
    }

    @Override
    protected void doRollback(DefaultTransactionStatus status) {
        super.doRollback(status);
        deferDatabaseWork(status, TransactionSynchronization.STATUS_ROLLED_BACK);
    }

    private void deferDatabaseWork(DefaultTransactionStatus status, int outcome) {
        if (!status.isNewSynchronization()) {
            return;
        }
        List<Runnable> tasks = new ArrayList<>();
        for (TransactionSynchronization hook : TransactionSynchronizationManager.getSynchronizations()) {
            if (hook instanceof AfterCommit.DatabaseWork work) {
                Runnable task = work.take(outcome);
                if (task != null) {
                    tasks.add(task);
                }
            }
        }
        if (!tasks.isEmpty()) {
            // Use the transaction as key so a nested REQUIRES_NEW call has its own callbacks.
            TransactionSynchronizationManager.bindResource(status.getTransaction(), (Runnable) () -> runAll(tasks));
        }
    }

    /** Spring resumes any suspended outer transaction only after cleanup returns. Keep callbacks independent. */
    private void runAll(List<Runnable> tasks) {
        for (Runnable task : tasks) {
            try {
                task.run();
            } catch (RuntimeException failure) {
                logger.warn("Transaction completion callback failed with " + failure.getClass().getSimpleName());
            }
        }
    }

    @Override
    protected void doCleanupAfterCompletion(Object transaction) {
        Object pending = TransactionSynchronizationManager.unbindResourceIfPossible(transaction);
        super.doCleanupAfterCompletion(transaction);
        if (pending instanceof Runnable work) {
            work.run();
        }
    }
}
