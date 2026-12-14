package com.example.aichinese.service.ai;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Service;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.dto.ai.AiHelperStatusResponse;
import com.example.aichinese.entity.enums.AiFeature;
import com.example.aichinese.service.PlatformSettingsService;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class AiHelperStatusService {

    /** The features the student's AI Helper tabs offer, in the order of {@link AiHelperStatusResponse#features()}. */
    static final List<AiFeature> STUDENT_FEATURES = List.of(
            AiFeature.CHAT_TUTOR, AiFeature.XIAOMEI_CONVERSATION, AiFeature.QUIZ_GENERATOR, AiFeature.STORY_GENERATOR,
            AiFeature.HANDWRITING_CHECK, AiFeature.PRONUNCIATION_CHECK);

    private final AiAvailabilityService availabilityService;
    private final AiUsageLimiter usage;
    private final PlatformSettingsService settings;
    private final UploadProperties uploads;

    /** Whether a Talk with Xiaomei conversation can start under its provider settings and the daily quota. */
    public boolean canStartConversation(Long userId) {
        return availabilityService.resolve(AiFeature.XIAOMEI_CONVERSATION).available()
                && usage.dailyUsage(userId).used() < usage.requestsPerDay();
    }

    public AiHelperStatusResponse forStudent(Long userId) {
        Map<AiFeature, AiRoute> routes = availabilityService.resolveAll();
        Map<String, Boolean> features = new LinkedHashMap<>();
        STUDENT_FEATURES.forEach(feature -> features.put(feature.name(), routes.get(feature).available()));
        var daily = usage.dailyUsage(userId);
        return new AiHelperStatusResponse(
                features,
                uploads.getAiAudioMaxFileSize().toBytes(), uploads.getAiImageMaxFileSize().toBytes(),
                daily.used(), usage.requestsPerDay(), daily.resetsAt(), settings.aiDisclaimerText());
    }
}
