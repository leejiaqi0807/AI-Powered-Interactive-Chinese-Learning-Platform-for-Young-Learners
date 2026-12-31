package com.example.aichinese.observability;

import java.util.concurrent.TimeUnit;

import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.stereotype.Component;

import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.metrics.IMetricsTracker;

@Component
final class PoolTimings implements BeanPostProcessor {
    @Override
    public Object postProcessBeforeInitialization(Object bean, String name) {
        if (bean instanceof HikariDataSource source && source.getMetricsTrackerFactory() == null
                && source.getMetricRegistry() == null) {
            source.setMetricsTrackerFactory((pool, stats) -> new IMetricsTracker() {
                @Override public void recordConnectionAcquiredNanos(long nanos) {
                    // Hikari also invokes this hook from recordBorrowTimeoutStats.
                    Signals.record("pool_wait", nanos, "completed");
                }
                @Override public void recordConnectionCreatedMillis(long millis) {
                    Signals.record("pool_create", TimeUnit.MILLISECONDS.toNanos(millis), "completed");
                }
                @Override public void recordConnectionUsageMillis(long millis) {
                    Signals.record("pool_usage", TimeUnit.MILLISECONDS.toNanos(millis), "completed");
                }
                @Override public void recordConnectionTimeout() {
                    Signals.record("pool_timeout", 0, "timeout");
                }
            });
        }
        return bean;
    }
}
