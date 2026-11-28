package com.example.aichinese.service.ai;

import org.springframework.stereotype.Service;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.dto.ai.AiHelperStatusResponse;
import com.example.aichinese.service.PlatformSettingsService;

import lombok.RequiredArgsConstructor;

@Service
@RequiredArgsConstructor
public class AiHelperStatusService {

    private final AiAvailabilityService availabilityService;
    private final AiUsageLimiter usage;
    private final PlatformSettingsService settings;
    private final UploadProperties uploads;

    /** Whether a text conversation can start under the same provider and daily quota as the Talk page. */
    public boolean canStartConversation(Long userId) {
        return availabilityService.getAvailability().available() && usage.dailyUsage(userId).used() < usage.requestsPerDay();
    }

    public AiHelperStatusResponse forStudent(Long userId) {
        var features = availabilityService.getAvailability();
        var daily = usage.dailyUsage(userId);
        return new AiHelperStatusResponse(
                features.available(), features.speechAnalysisAvailable(), features.imageAnalysisAvailable(),
                uploads.getAiAudioMaxFileSize().toBytes(), uploads.getAiImageMaxFileSize().toBytes(),
                daily.used(), usage.requestsPerDay(), daily.resetsAt(), settings.aiDisclaimerText());
    }
}
