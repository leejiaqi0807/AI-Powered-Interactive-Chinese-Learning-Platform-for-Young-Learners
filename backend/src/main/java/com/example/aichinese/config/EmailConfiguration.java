package com.example.aichinese.config;

import java.util.List;
import java.util.Map;
import java.util.Set;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.context.properties.bind.Bindable;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.util.StringUtils;

import com.example.aichinese.service.EmailService;
import com.example.aichinese.service.SmtpEmailService;

import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import lombok.extern.slf4j.Slf4j;

@Slf4j
@Configuration(proxyBeanMethods = false)
public class EmailConfiguration {

    private static final Set<String> SUPPORTED_PROD_PROTOCOLS = Set.of("smtp", "smtps");
    private static final List<String> TLS_OVERRIDES = List.of(
            ".ssl.trust", ".ssl.socketFactory.class", ".socketFactory.class");

    @Bean
    EmailService emailService(Environment environment, EmailProperties properties, ObjectProvider<JavaMailSender> sender) {
        boolean production = ProductionProfiles.isActive(environment);
        if (production && !properties.enabled()) {
            throw new IllegalStateException("SMTP_ENABLED must be true when the prod profile is active.");
        }
        // Account links must be valid even when delivery is paused.
        var resetPage = properties.resolvePasswordResetBaseUri();
        if (!properties.enabled()) {
            return (recipient, subject, body) -> {
                log.info("Email sending skipped because SMTP is disabled.");
                return false;
            };
        }
        String from = validateSmtpConfiguration(environment, properties, production);
        if (production) {
            HttpUrlValidation.requirePublicHttpsUrl(resetPage, "app.email.password-reset-base-url",
                    "when app.email.enabled=true and the prod profile is active");
        }
        return new SmtpEmailService(sender.getObject(), from);
    }

    private static String validateSmtpConfiguration(
            Environment environment, EmailProperties emailProperties, boolean productionProfileActive) {
        // Jakarta Mail resolves transport providers case-sensitively and without trimming ("smtp" / "smtps").
        String protocol = environment.getProperty("spring.mail.protocol", "smtp");
        if (productionProfileActive && !SUPPORTED_PROD_PROTOCOLS.contains(protocol)) {
            throw new IllegalStateException(
                    "spring.mail.protocol must be lowercase smtp or smtps when the prod profile is active.");
        }
        // Bind spring.mail.properties through Spring Boot's Binder (matching MailProperties / JavaMailSenderImpl)
        // so bracketed map keys like spring.mail.properties.[mail.smtp.ssl.trust] cannot bypass this check.
        Map<String, String> mailProperties = Binder.get(environment)
                .bind("spring.mail.properties", Bindable.mapOf(String.class, String.class))
                .orElse(Map.of());
        String keyPrefix = "mail." + protocol;

        String host = environment.getProperty("spring.mail.host");
        requireText("spring.mail.host", host);

        String username = environment.getProperty("spring.mail.username");
        String password = environment.getProperty("spring.mail.password");
        boolean smtpAuth = jakartaBoolean(mailProperties, keyPrefix + ".auth", true);
        if (smtpAuth) {
            requireText("spring.mail.username", username);
            requireText("spring.mail.password", password);
        }

        // Refuses a From address (or its SMTP username fallback) that is not one clean header line.
        String resolvedFrom = emailProperties.resolveFrom(username);
        if (!productionProfileActive) {
            return resolvedFrom;
        }
        rejectPlaceholder("spring.mail.host", host);
        if (smtpAuth) {
            rejectPlaceholder("spring.mail.username", username);
            rejectPlaceholder("spring.mail.password", password);
        }
        rejectPlaceholder("app.email.from", resolvedFrom);
        if (!StringUtils.hasText(emailProperties.from()) && !StringUtils.hasText(username)) {
            throw new IllegalStateException(
                    "app.email.from must be configured when the prod profile is active without an SMTP username.");
        }
        validateInternetAddress(resolvedFrom);
        requireVerifiedTls(mailProperties, protocol, keyPrefix);
        return resolvedFrom;
    }

    /**
     * The production transport: implicit TLS (smtps) or required STARTTLS, with the server's identity checked and
     * no setting that skips the certificate checks.
     */
    private static void requireVerifiedTls(Map<String, String> mailProperties, String protocol, String keyPrefix) {
        boolean implicitTls = "smtps".equals(protocol);
        boolean encryptedTransport = implicitTls || jakartaBoolean(mailProperties, keyPrefix + ".ssl.enable", false)
                || (jakartaBoolean(mailProperties, keyPrefix + ".starttls.enable", false)
                        && jakartaBoolean(mailProperties, keyPrefix + ".starttls.required", false));
        // Angus checks the server identity by default on the smtps transport.
        boolean checkServerIdentity = jakartaBoolean(mailProperties, keyPrefix + ".ssl.checkserveridentity", implicitTls);
        if (!encryptedTransport || !checkServerIdentity) {
            throw new IllegalStateException(
                    "SMTP TLS with server identity verification must remain enabled when the prod profile is active.");
        }
        // Jakarta Mail trusts '*' (every host) or each host listed in ssl.trust without validating its certificate
        // chain, and a socket factory replaces the certificate checks altogether: either would leave at most the
        // host-name check.
        String propertyPrefix = "spring.mail.properties." + keyPrefix;
        for (String suffix : TLS_OVERRIDES) {
            if (StringUtils.hasText(mailProperties.get(keyPrefix + suffix))) {
                throw new IllegalStateException(
                        propertyPrefix + suffix + " must not be set when the prod profile is active.");
            }
        }
    }

    /**
     * Matches Jakarta / Angus Mail's {@code PropUtil.getBoolean}: untrimmed, case-insensitive {@code "true"} when the
     * default is false, and anything other than {@code "false"} when the default is true.
     */
    private static boolean jakartaBoolean(Map<String, String> properties, String key, boolean defaultValue) {
        String value = properties.get(key);
        if (value == null) {
            return defaultValue;
        }
        return defaultValue ? !"false".equalsIgnoreCase(value) : "true".equalsIgnoreCase(value);
    }

    private static void requireText(String propertyName, String value) {
        if (!StringUtils.hasText(value)) {
            throw new IllegalStateException(propertyName + " must be configured when app.email.enabled=true.");
        }
    }

    private static void rejectPlaceholder(String propertyName, String value) {
        if (ProductionProfiles.isPlaceholder(value)) {
            throw new IllegalStateException(
                    propertyName + " must not use a placeholder value when the prod profile is active.");
        }
    }

    private static void validateInternetAddress(String address) {
        try {
            new InternetAddress(address, true);
        } catch (AddressException invalid) {
            throw new IllegalStateException(
                    "Resolved email From address must be a valid email address when the prod profile is active.",
                    invalid);
        }
    }
}
