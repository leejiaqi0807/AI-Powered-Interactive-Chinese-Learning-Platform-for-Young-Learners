package com.example.aichinese.config;

import java.time.DateTimeException;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAccessor;

import org.springframework.boot.jackson.autoconfigure.JsonMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import tools.jackson.core.JsonGenerator;
import tools.jackson.core.JsonParser;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.SerializationContext;
import tools.jackson.databind.deser.std.StdDeserializer;
import tools.jackson.databind.module.SimpleModule;
import tools.jackson.databind.ser.std.StdSerializer;

/**
 * Timestamps are kept as server-local {@link LocalDateTime} (entities, {@code LocalDateTime.now()}), and a browser
 * reads an ISO date-time without an offset as its own local time. So every {@code LocalDateTime} in a response is
 * written with the server's offset ({@code 2026-11-14T13:00:00+08:00}): the viewer sees the right moment whatever
 * zone the server or the viewer is in. A request may send such a timestamp back (a practice run's start): with an
 * offset it is read as that moment in server-local time, without one as it is.
 */
@Configuration(proxyBeanMethods = false)
public class JsonTimeConfig {

    @Bean
    JsonMapperBuilderCustomizer serverLocalTimestampsWithOffset() {
        return builder -> builder.addModule(new SimpleModule("server-local-time")
                .addSerializer(LocalDateTime.class, new ServerLocalDateTimeSerializer())
                .addDeserializer(LocalDateTime.class, new ServerLocalDateTimeDeserializer()));
    }

    private static final class ServerLocalDateTimeSerializer extends StdSerializer<LocalDateTime> {

        ServerLocalDateTimeSerializer() {
            super(LocalDateTime.class);
        }

        @Override
        public void serialize(LocalDateTime value, JsonGenerator generator, SerializationContext provider) {
            generator.writeString(
                    value.atZone(ZoneId.systemDefault()).toOffsetDateTime().format(DateTimeFormatter.ISO_OFFSET_DATE_TIME));
        }
    }

    private static final class ServerLocalDateTimeDeserializer extends StdDeserializer<LocalDateTime> {

        ServerLocalDateTimeDeserializer() {
            super(LocalDateTime.class);
        }

        @Override
        public LocalDateTime deserialize(JsonParser parser, DeserializationContext context) {
            String text = parser.getValueAsString();
            if (text == null) {
                return (LocalDateTime) context.handleUnexpectedToken(LocalDateTime.class, parser);
            }
            String value = text.strip();
            if (value.isEmpty()) {
                return null;
            }
            try {
                TemporalAccessor parsed =
                        DateTimeFormatter.ISO_DATE_TIME.parseBest(value, OffsetDateTime::from, LocalDateTime::from);
                return parsed instanceof OffsetDateTime withOffset
                        ? withOffset.atZoneSameInstant(ZoneId.systemDefault()).toLocalDateTime()
                        : (LocalDateTime) parsed;
            } catch (DateTimeException exception) {
                return (LocalDateTime) context.handleWeirdStringValue(
                        LocalDateTime.class, value, "Expected an ISO date-time, with or without an offset");
            }
        }
    }
}
