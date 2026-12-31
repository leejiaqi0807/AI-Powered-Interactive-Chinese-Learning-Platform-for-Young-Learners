package com.example.aichinese.observability;

import java.net.SocketTimeoutException;
import java.net.http.HttpTimeoutException;
import java.sql.SQLTimeoutException;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CancellationException;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.LongAdder;
import java.util.regex.Pattern;

import org.slf4j.LoggerFactory;

import com.example.aichinese.util.RequestIdHolder;

/** Fixed series. Never accepts a metric label, request path, statement or error message from the wire. */
public final class Signals {
    private static final String[] NAMES = {
        "api", "health", "auth", "admin", "learn", "other", "ai", "speech", "mail", "speech_decode",
        "ai_stream", "async_queue", "async_task", "mail_dispatch", "job_cleanup", "job_erasure", "job_digest",
        "job_goal", "job_mistakes", "pool_wait", "pool_timeout", "pool_create", "pool_usage", "db_statement", "transaction",
        "db_probe", "ai_config", "db_conflict", "db_failure", "db_slow", "api_stream", "http_4xx", "http_5xx"
    };
    private static final Set<String> OUTCOMES = Set.of("ok", "error", "invalid", "timeout", "unavailable",
            "cancelled", "rejected", "rollback", "completed");
    static final long[] LIMITS_MS = {1,2,5,10,20,30,50,75,100,150,200,300,500,750,1000,1500,2000,2500,
            3000,5000,8000,10000,15000,20000,30000,60000,120000};
    private static final Map<String, Series> SERIES = new LinkedHashMap<>();
    private static final Pattern UUID_V4 = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
    private static final ArrayDeque<Event> RECENT = new ArrayDeque<>();
    private static final int MAX_EVENTS = 256;
    private static final long MAX_AGE = TimeUnit.MINUTES.toMillis(15);
    private static final String PROCESS = UUID.randomUUID().toString();

    static {
        for (String name : NAMES) SERIES.put(name, new Series());
    }

    private Signals() {}

    static boolean validId(String id) {
        return id != null && UUID_V4.matcher(id).matches();
    }

    static boolean known(String name, String outcome) {
        return SERIES.containsKey(name) && OUTCOMES.contains(outcome);
    }

    private static final class Series {
        final Map<String, LongAdder> outcomes = new LinkedHashMap<>();
        final LongAdder[] histogram = new LongAdder[LIMITS_MS.length + 1];
        final LongAdder active = new LongAdder();
        final LongAdder micros = new LongAdder();
        final AtomicLong lastSuccess = new AtomicLong();
        final AtomicLong lastFailure = new AtomicLong();
        final AtomicLong nextLog = new AtomicLong();
        final LongAdder suppressed = new LongAdder();
        Series() {
            OUTCOMES.forEach(k -> outcomes.put(k, new LongAdder()));
            Arrays.setAll(histogram, i -> new LongAdder());
        }
    }

    public static long begin(String name) {
        Series s = SERIES.get(name);
        if (s != null) s.active.increment();
        return System.nanoTime();
    }

    public static void end(String name, long started, String result) {
        Series s = SERIES.get(name);
        if (s == null) return;
        s.active.decrement();
        record(name, System.nanoTime() - started, result);
    }

    public static long count(String name, String result) {
        Series s = SERIES.get(name);
        if (s == null || !OUTCOMES.contains(result)) return 0;
        return s.outcomes.get(result).sum();
    }

    public static String outcome(Throwable failure) {
        for (int i = 0; i < 8 && failure != null; i++, failure = failure.getCause()) {
            if (failure instanceof TimeoutException || failure instanceof SQLTimeoutException
                    || failure instanceof SocketTimeoutException || failure instanceof HttpTimeoutException
                    || failure instanceof org.springframework.dao.QueryTimeoutException) return "timeout";
            if (failure instanceof InterruptedException || failure instanceof CancellationException) return "cancelled";
            if (failure instanceof RejectedExecutionException) return "rejected";
            if (failure instanceof java.net.ConnectException) return "unavailable";
        }
        return "error";
    }

    public static void record(String name, long nanos, String result) {
        Series s = SERIES.get(name);
        if (s == null || result == null || !OUTCOMES.contains(result)) return;
        long now = System.currentTimeMillis();
        long duration = Math.max(0, nanos);
        int bucket = Arrays.binarySearch(LIMITS_MS, duration == 0 ? 0 : (duration - 1) / 1_000_000 + 1);
        s.histogram[bucket >= 0 ? bucket : -bucket - 1].increment();
        s.micros.add(duration / 1000);
        s.outcomes.get(result).increment();
        boolean success = result.equals("ok") || result.equals("completed");
        (success ? s.lastSuccess : s.lastFailure).set(now);
        String id = RequestIdHolder.get();
        boolean tracked = id != null && UUID_V4.matcher(id).matches();
        if (tracked) {
            synchronized (RECENT) {
                if (RECENT.size() == MAX_EVENTS) RECENT.removeFirst();
                RECENT.addLast(new Event(now, id, name, result, duration / 1000));
            }
        }
        if (!success && !result.equals("invalid") && !result.equals("cancelled") && !result.equals("rollback")
                && !name.startsWith("http_") && !name.equals("api")) {
            long next = s.nextLog.get();
            if (now >= next && s.nextLog.compareAndSet(next, now + 60_000)) {
                LoggerFactory.getLogger(Signals.class).warn(
                        "event=operation_failure operation={} result={} requestId={} suppressed={}",
                        name, result, tracked ? id : "-", s.suppressed.sumThenReset());
            } else {
                s.suppressed.increment();
            }
        }
    }

    public record Event(long at, String id, String name, String outcome, long us) {}

    static Event[] events(long now) {
        synchronized (RECENT) {
            RECENT.removeIf(e -> now - e.at > MAX_AGE || now < e.at);
            return RECENT.toArray(Event[]::new);
        }
    }

    static Map<String, Object> snapshot(Map<String, Long> gauges) {
        Map<String, Object> metrics = new LinkedHashMap<>();
        SERIES.forEach((name, s) -> {
            Map<String, Long> results = new LinkedHashMap<>();
            s.outcomes.forEach((k, v) -> results.put(k, v.sum()));
            metrics.put(name, Map.of("counts", results, "active", Math.max(0, s.active.sum()),
                    "us", s.micros.sum(), "lastOk", s.lastSuccess.get(), "lastIssue", s.lastFailure.get(),
                    "histogram", Arrays.stream(s.histogram).mapToLong(LongAdder::sum).toArray()));
        });
        return Map.of("version", 1, "at", System.currentTimeMillis(), "process", PROCESS, "gauges", gauges,
                "bounds", LIMITS_MS.clone(), "operations", metrics);
    }
}
