package com.example.aichinese.service.learn;

import java.time.LocalDateTime;
import java.util.EnumMap;
import java.util.Map;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.learn.AnswerInsightsResponse;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.PracticeAnswerRepository;
import com.example.aichinese.repository.PracticeAnswerRepository.InsightCounts;
import com.example.aichinese.repository.ServedHintRepository;
import com.example.aichinese.repository.ServedHintRepository.HintCount;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.StudentLearningAccessService;

import lombok.RequiredArgsConstructor;

/** How sure the student's Practice answers were over the last 7 days, and how many hints were used anywhere. */
@Service
@RequiredArgsConstructor
public class AnswerInsightsService {

    private final PracticeAnswerRepository answerRepository;
    private final ServedHintRepository servedHintRepository;
    private final LearnClock clock;
    private final StudentLearningAccessService accessService;

    @Transactional(readOnly = true)
    public AnswerInsightsResponse thisWeek(SecurityUserDetails currentUser) {
        StudentProfile student = accessService.requireStudent(currentUser);
        LocalDateTime weekStart = clock.weekStart();
        // Count every hint when opened, even before the learner answers the question.
        var byType = new EnumMap<PracticeType, Long>(PracticeType.class);
        long outsidePractice = 0;
        for (HintCount row : servedHintRepository.countByActivitySince(student.getId(), weekStart)) {
            PracticeType type = PracticeType.tryFrom(row.getActivity()).orElse(null);
            if (type == null) {
                outsidePractice += row.getTotal();
            } else {
                byType.merge(type, row.getTotal(), Long::sum);
            }
        }

        long sureAndRight = 0;
        long luckyGuesses = 0;
        long sureButWrong = 0;
        long wrongGuesses = 0;
        // Add earlier hints used by this week's answers without counting the same delivery twice.
        for (InsightCounts row : answerRepository.countInsightsSince(student.getId(), weekStart)) {
            sureAndRight += row.getSureAndRight();
            luckyGuesses += row.getLuckyGuesses();
            sureButWrong += row.getSureButWrong();
            wrongGuesses += row.getWrongGuesses();
            byType.merge(row.getPracticeType(), row.getCarriedHints(), Long::sum);
        }
        long practiceHints = byType.values().stream().mapToLong(Long::longValue).sum();
        return new AnswerInsightsResponse(sureAndRight, luckyGuesses, sureButWrong, wrongGuesses,
                outsidePractice + practiceHints, leadingActivity(byType, outsidePractice));
    }

    /** Only name an activity when it beats lessons and Revision. Break practice ties by name. */
    private static PracticeType leadingActivity(Map<PracticeType, Long> byType, long outsidePractice) {
        PracticeType leader = null;
        long highest = outsidePractice;
        for (var entry : byType.entrySet()) {
            PracticeType type = entry.getKey();
            long count = entry.getValue();
            if (count > highest || (count == highest && leader != null && type.name().compareTo(leader.name()) < 0)) {
                leader = type;
                highest = count;
            }
        }
        return leader;
    }
}
