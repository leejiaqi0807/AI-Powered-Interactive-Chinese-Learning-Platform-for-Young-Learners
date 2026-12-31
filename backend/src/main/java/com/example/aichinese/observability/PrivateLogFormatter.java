package com.example.aichinese.observability;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

import org.springframework.boot.logging.structured.StructuredLogFormatter;

import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.IThrowableProxy;
import tools.jackson.databind.json.JsonMapper;

/**
 * Production console allowlist. Never serialize a request, arbitrary message, arguments, MDC,
 * suppressed exception, stack trace or provider payload. Keep every level and the alarm contract.
 */
public final class PrivateLogFormatter implements StructuredLogFormatter<ILoggingEvent> {
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Pattern CODE = Pattern.compile("\\b(?:HHH|SQL|MY-)[0-9]{4,9}\\b");
    private static final Pattern TYPE = Pattern.compile("[a-zA-Z0-9._$]{1,160}");
    private static final Pattern HTTP = Pattern.compile("Provider answered with HTTP [45][0-9]{2}\\b");
    private static final Pattern ADMIN = Pattern.compile("MS_ADMIN_SECURITY event=ADMIN_(?:DEVICE_MISMATCH|SESSION_REPLAY|PROOF_LOCKED|RESCUE_STARTED|PASSWORD_RECOVERED|EMAIL_CHANGED|DISABLED|NEW_DEVICE|FACTOR_ACTIVATED|PASSWORD_RESET|PASSWORD_CHANGED|CREATED|REACTIVATED|REPLACE_STARTED)");
    private static final String[] CATEGORIES = {
        "Started AichineseApplication", "Starting AichineseApplication", "Database contract refused:",
        "Database passwords must not be supplied via environment variables.", "Application run failed",
        "Email sending failed", "Tencent pronunciation assessment failed", "Pronunciation assessment failed",
        "Tencent pronunciation assessment returned", "Tencent pronunciation assessment protocol",
        "AI provider request failed", "AI chat stream failed", "Database unreachable",
        "Validation rejected", "Unreadable request", "Unsupported request", "Request failed with HTTP",
        "Database conflict", "Illegal argument rejected", "Multipart request rejected",
        "Missing multipart part", "Unhandled exception caught", "Async task", "Failed to store uploaded file",
        "Connection is not available", "CannotCreateTransactionException", "Unable to acquire JDBC Connection",
        "event=database_readiness state=down", "event=database_readiness state=recovered",
        "event=observations state=unavailable", "event=observations state=recovered"
    };

    @Override
    public String format(ILoggingEvent event) {
        var fields = new LinkedHashMap<String, Object>();
        fields.put("at", event.getTimeStamp());
        fields.put("level", event.getLevel().toString());
        String source = event.getLoggerName();
        fields.put("logger", type(source));
        Map<String, String> context = event.getMDCPropertyMap();
        String id = context == null ? null : context.get("requestId");
        if (Signals.validId(id)) fields.put("requestId", id);
        String message = event.getFormattedMessage();
        message = message == null ? "" : message.substring(0, Math.min(message.length(), 1024));
        fields.put("event", category(message, source));
        var code = CODE.matcher(message);
        if (code.find()) fields.put("code", code.group());
        IThrowableProxy problem = event.getThrowableProxy();
        for (int i = 0; i < 10 && problem != null; i++, problem = problem.getCause()) {
            fields.put("exception", type(problem.getClassName()));
            String error = problem.getMessage();
            if (error != null) {
                if (error.startsWith(CATEGORIES[2])) fields.put("guard", CATEGORIES[2]);
                if (error.equals(CATEGORIES[3])) fields.put("guard", CATEGORIES[3]);
                if (error.contains("Connection is not available")) fields.put("pool", "Connection is not available");
            }
        }
        return JSON.writeValueAsString(fields) + System.lineSeparator();
    }

    private static String type(String name) {
        return name != null && TYPE.matcher(name).matches() ? name : "unknown";
    }

    private static String category(String message, String source) {
        if (ADMIN.matcher(message).matches()) return message;
        if (Signals.class.getName().equals(source) && message.startsWith("event=operation_failure ")) {
            String[] parts = message.split(" ");
            if (parts.length == 5 && parts[1].startsWith("operation=") && parts[2].startsWith("result=")
                    && Signals.known(parts[1].substring(10), parts[2].substring(7))
                    && parts[4].matches("suppressed=[0-9]{1,19}")) {
                return "operation_failure " + parts[1] + " " + parts[2] + " " + parts[4];
            }
        }
        if (message.contains("latest verified version of MySQL is 9.4")) return "Flyway latest verified version of MySQL is 9.4";
        if (message.startsWith("AI provider request failed")) {
            var status = HTTP.matcher(message);
            if (status.find()) return "AI provider request failed " + status.group();
        }
        for (String value : CATEGORIES) if (message.startsWith(value)) return value;
        if (message.contains("Connection is not available")) return "Connection is not available";
        if (message.contains("TimeoutException") || message.contains("timed out")) return "timed out";
        if (message.contains("deprecated")) return "deprecation_warning";
        return "component_event";
    }
}
