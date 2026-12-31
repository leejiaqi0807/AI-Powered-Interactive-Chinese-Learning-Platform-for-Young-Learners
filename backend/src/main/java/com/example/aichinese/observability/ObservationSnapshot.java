package com.example.aichinese.observability;

import java.io.IOException;
import java.lang.management.ManagementFactory;
import java.lang.management.MemoryUsage;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermission;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

import javax.sql.DataSource;

import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.stereotype.Component;

import com.zaxxer.hikari.HikariDataSource;
import jakarta.annotation.PreDestroy;
import tools.jackson.databind.json.JsonMapper;

/** Opt-in, one-way local output. No scrape endpoint or control plane in the web application. */
@Component
final class ObservationSnapshot {
    private final String directory;
    private final ObjectProvider<DataSource> source;
    private final ObjectProvider<ThreadPoolTaskExecutor> workers;
    private ScheduledExecutorService timer;
    private boolean failed;
    private JsonMapper mapper;

    ObservationSnapshot(@Value("${APP_OBSERVABILITY_DIR:}") String directory, ObjectProvider<DataSource> source,
            @Qualifier("applicationTaskExecutor") ObjectProvider<ThreadPoolTaskExecutor> workers) {
        this.directory = directory;
        this.source = source;
        this.workers = workers;
    }

    @EventListener(ApplicationReadyEvent.class)
    synchronized void start() {
        if (directory.isBlank() || timer != null) return;
        mapper = JsonMapper.builder().build();
        timer = Executors.newSingleThreadScheduledExecutor(
                Thread.ofPlatform().name("private-observations").daemon().factory());
        timer.scheduleWithFixedDelay(this::write, 5, 30, TimeUnit.SECONDS);
    }

    static Path validate(Path path) throws IOException {
        if (!path.isAbsolute() || !path.normalize().equals(path)
                || !Files.isDirectory(path, LinkOption.NOFOLLOW_LINKS)) throw new IOException("Private directory required");
        for (Path part = path; part != null; part = part.getParent()) {
            if (Files.isSymbolicLink(part)) throw new IOException("Linked directory");
        }
        path = path.toRealPath();
        if (path.getFileSystem().supportedFileAttributeViews().contains("posix")) {
            Set<PosixFilePermission> allowed = Set.of(PosixFilePermission.OWNER_READ,
                    PosixFilePermission.OWNER_WRITE, PosixFilePermission.OWNER_EXECUTE);
            if (!Files.getPosixFilePermissions(path).equals(allowed)) throw new IOException("Require mode 0700");
        }
        return path;
    }

    private void replace(Path dir, String name, Object record) throws IOException {
        byte[] encoded = mapper.writeValueAsBytes(record);
        if (encoded.length > 131072) throw new IOException("Snapshot size limit");
        Path temp = Files.createTempFile(dir, ".sample-", ".tmp");
        try {
            Files.write(temp, encoded);
            Files.move(temp, dir.resolve(name), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    void write() {
        try {
            Path dir = validate(Path.of(directory));
            replace(dir, "metrics.json", Signals.snapshot(gauges()));
            replace(dir, "trace.json", Signals.events(System.currentTimeMillis()));
            if (failed) LoggerFactory.getLogger(getClass()).info("event=observations state=recovered");
            failed = false;
        } catch (Exception unavailable) {
            if (!failed) LoggerFactory.getLogger(getClass()).warn("event=observations state=unavailable");
            failed = true;
        }
    }

    Map<String, Long> gauges() {
        Map<String, Long> values = new LinkedHashMap<>();
        var jvm = ManagementFactory.getMemoryMXBean();
        MemoryUsage heap = jvm.getHeapMemoryUsage();
        values.put("heapUsedBytes", heap.getUsed());
        values.put("heapMaxBytes", heap.getMax());
        values.put("nonHeapBytes", jvm.getNonHeapMemoryUsage().getUsed());
        var threads = ManagementFactory.getThreadMXBean();
        values.put("threads", (long) threads.getThreadCount());
        values.put("peakThreads", (long) threads.getPeakThreadCount());
        long cycles = 0;
        long millis = 0;
        for (var gc : ManagementFactory.getGarbageCollectorMXBeans()) {
            cycles += Math.max(0, gc.getCollectionCount());
            millis += Math.max(0, gc.getCollectionTime());
        }
        values.put("gcCount", cycles);
        values.put("gcMs", millis);
        if (ManagementFactory.getOperatingSystemMXBean() instanceof com.sun.management.OperatingSystemMXBean os) {
            long cpu = os.getProcessCpuTime();
            if (cpu >= 0) values.put("cpuMs", cpu / 1_000_000);
        }
        values.put("cores", (long) Runtime.getRuntime().availableProcessors());
        values.put("uptimeMs", ManagementFactory.getRuntimeMXBean().getUptime());
        if (source.getIfUnique() instanceof HikariDataSource data && data.getHikariPoolMXBean() != null) {
            var pool = data.getHikariPoolMXBean();
            values.put("poolActive", (long) pool.getActiveConnections());
            values.put("poolIdle", (long) pool.getIdleConnections());
            values.put("poolTotal", (long) pool.getTotalConnections());
            values.put("poolWaiting", (long) pool.getThreadsAwaitingConnection());
            values.put("poolMax", (long) data.getMaximumPoolSize());
        }
        var executor = workers.getIfAvailable();
        if (executor != null) {
            var pool = executor.getThreadPoolExecutor();
            values.put("queueDepth", (long) pool.getQueue().size());
            values.put("queueCapacity", (long) executor.getQueueCapacity());
            values.put("workers", (long) pool.getPoolSize());
            values.put("workerMax", (long) pool.getMaximumPoolSize());
            values.put("workersActive", (long) pool.getActiveCount());
            values.put("tasksCompleted", pool.getCompletedTaskCount());
        }
        return values;
    }

    @PreDestroy
    synchronized void stop() {
        if (timer != null) timer.shutdownNow();
    }
}
