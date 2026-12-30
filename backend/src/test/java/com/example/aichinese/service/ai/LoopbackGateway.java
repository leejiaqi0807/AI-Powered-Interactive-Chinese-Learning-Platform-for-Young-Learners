package com.example.aichinese.service.ai;

import com.example.aichinese.service.ContentSafetyService;
import com.example.aichinese.service.account.PrivacyLedger;
import org.springframework.context.annotation.Primary;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

/** Test classpath only. Stub protocol suites cannot reach a real model, even with a valid key. */
@Component
@Primary
@Profile("demo | loopback")
public class LoopbackGateway extends AiGateway {
    LoopbackGateway(PrivacyLedger ledger, AiAvailabilityService availability, ContentSafetyService safety,
                    AiUsageLimiter limiter, AiProviderClient provider, TencentPronunciationClient voice, AiLogService logs) {
        super(ledger, availability, safety, limiter, provider, voice, logs);
    }

    @Override
    boolean permittedDestination(AiRoute route) {
        var target = java.net.URI.create(route.text().baseUrl());
        return "http".equals(target.getScheme()) && "127.0.0.1".equals(target.getHost())
                && target.getPort() > 0 && target.getUserInfo() == null;
    }
}
