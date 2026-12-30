package com.example.aichinese.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.support.ApiIntegrationTest;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

class SupportErasureIntegrationTests extends ApiIntegrationTest {
    @Autowired PendingSupportErasure queue;
    @Autowired PlatformTransactionManager manager;

    @Test
    void rollbackPreservesFilesAndRetryCompletesOnlyCommittedErasure(@TempDir Path base) throws Exception {
        String key = UUID.randomUUID() + ".png";
        String unrelated = UUID.randomUUID() + ".jpg";
        Path support = Files.createDirectory(base.resolve("support"));
        Path preserved = Files.writeString(support.resolve(unrelated), "other fixture");
        Path file = Files.writeString(support.resolve(key), "fixture");
        var settings = new UploadProperties();
        settings.setDirectory(base.toString());
        var worker = new PendingSupportErasure(jdbc, settings);
        var files = List.of(new UploadStorageSupport.ManagedFileRef(1L, key));
        var tx = new TransactionTemplate(manager);
        tx.executeWithoutResult(status -> {
            queue.remember(files);
            status.setRollbackOnly();
        });
        assertThat(count(key)).isZero();
        assertThat(file).exists();
        tx.executeWithoutResult(status -> {
            queue.remember(files);
            queue.remember(files);
        });
        assertThat(count(key)).isOne();
        // A non-file at the queued path must be left alone. The queue survives until retry.
        Files.move(file, base.resolve("waiting"));
        Files.createDirectory(file);
        worker.reconcile();
        assertThat(count(key)).isOne();
        assertThat(file).isDirectory();
        Files.delete(file);
        Files.move(base.resolve("waiting"), file);
        worker.reconcile();
        worker.reconcile();
        assertThat(file).doesNotExist();
        assertThat(count(key)).isZero();
        assertThat(preserved).hasContent("other fixture");
    }

    private long count(String key) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM pending_support_erasure WHERE stored_name=?", Long.class, key);
    }
}
