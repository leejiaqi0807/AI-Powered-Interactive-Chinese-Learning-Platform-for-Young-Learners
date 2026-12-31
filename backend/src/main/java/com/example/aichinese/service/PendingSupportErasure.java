package com.example.aichinese.service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.Collection;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.observability.Signals;
import com.example.aichinese.service.UploadStorageSupport.ManagedFileRef;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/** Compensates for a crash or I/O error after account deletion commits but before the file disappears. */
@Service
@Slf4j
@RequiredArgsConstructor
public class PendingSupportErasure {
    private static final Pattern KEY = Pattern.compile(
            "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(?:png|jpg|jpeg)",
            Pattern.CASE_INSENSITIVE);
    private final JdbcTemplate db;
    private final UploadProperties storage;

    @Transactional(propagation = Propagation.MANDATORY)
    public void remember(Collection<ManagedFileRef> files) {
        if (files.isEmpty()) return;
        db.batchUpdate("""
                INSERT INTO pending_support_erasure(stored_name,queued_at) VALUES (?,UTC_TIMESTAMP(6))
                ON DUPLICATE KEY UPDATE checked_at=NULL
                """, files, 200, (ps, file) -> ps.setString(1, file.storedFileName()));
    }

    // Never scan, follow symlinks or remove a record still referenced by a file. Repeat after interrupted runs.
    @Scheduled(fixedDelay = 60, initialDelay = 5, timeUnit = TimeUnit.MINUTES)
    public void reconcile() {
        long started = Signals.begin("job_erasure");
        String outcome = "error";
        try {
            outcome = pendingRemovals() == 0 ? "ok" : "error";
        } catch (RuntimeException failure) {
            outcome = Signals.outcome(failure);
            throw failure;
        } finally {
            Signals.end("job_erasure", started, outcome);
        }
    }

    private int pendingRemovals() {
        var pending = db.queryForList("""
                SELECT stored_name FROM pending_support_erasure
                ORDER BY checked_at, queued_at LIMIT 100
                """, String.class);
        if (pending.isEmpty()) return 0;
        Path base = UploadStorageSupport.resolveBaseDirectory(storage.getDirectory()).resolve("support");
        int refused = 0;
        for (String key : pending) {
            boolean done = false;
            try {
                if (KEY.matcher(key).matches() && Files.isDirectory(base, LinkOption.NOFOLLOW_LINKS)
                        && !Boolean.TRUE.equals(db.queryForObject(
                        "SELECT EXISTS(SELECT 1 FROM uploaded_files WHERE stored_file_name=?)", Boolean.class, key))) {
                    Path file = base.resolve(key);
                    if (Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS)) Files.deleteIfExists(file);
                    done = Files.notExists(file, LinkOption.NOFOLLOW_LINKS);
                }
            } catch (IOException | SecurityException ignored) {
                // Retain for another attempt. Do not log a storage path or the exception message.
            }
            if (done) db.update("DELETE FROM pending_support_erasure WHERE stored_name=?", key);
            else {
                refused++;
                db.update("UPDATE pending_support_erasure SET checked_at=UTC_TIMESTAMP(6) WHERE stored_name=?", key);
            }
        }
        if (refused > 0) log.warn("Support attachment removals requiring review or retry: {}", refused);
        return refused;
    }
}
