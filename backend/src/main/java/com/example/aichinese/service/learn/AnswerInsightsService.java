package com.example.aichinese.service.learn;

import java.time.LocalDateTime;
import java.util.List;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.example.aichinese.dto.learn.AnswerInsightsResponse;
import com.example.aichinese.entity.StudentProfile;
import com.example.aichinese.entity.enums.PracticeType;
import com.example.aichinese.repository.PracticeAnswerRepository;
import com.example.aichinese.repository.PracticeAnswerRepository.InsightCounts;
import com.example.aichinese.repository.ServedHintRepository;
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
        List<InsightCounts> counts = answerRepository.countInsightsSince(student.getId(), weekStart);
        long sureAndRight = 0;
        long luckyGuesses = 0;
        long sureButWrong = 0;
        long wrongGuesses = 0;
        // Tracing has hints but no checked answers.
        long practiceHints = servedHintRepository.countTracingHintsSince(student.getId(), weekStart);
        long topHintCount = practiceHints;
        PracticeType mostHintsIn = practiceHints > 0 ? PracticeType.TRACING : null;
        for (InsightCounts row : counts) {
            sureAndRight += row.getSureAndRight();
            luckyGuesses += row.getLuckyGuesses();
            sureButWrong += row.getSureButWrong();
            wrongGuesses += row.getWrongGuesses();
            long typeHints = row.getHintsUsed();
            practiceHints += typeHints;
            if (typeHints > topHintCount || (typeHints == topHintCount && mostHintsIn != null
                    && row.getPracticeType().name().compareTo(mostHintsIn.name()) < 0)) {
                mostHintsIn = row.getPracticeType();
                topHintCount = typeHints;
            }
        }
        // Lessons and Revision have hints too. "Most in" names an activity only when it really leads.
        long hintsUsed = Math.max(practiceHints, servedHintRepository.countSince(student.getId(), weekStart));
        if (servedHintRepository.countOutsidePracticeSince(student.getId(), weekStart) >= topHintCount) {
            mostHintsIn = null;
        }
        return new AnswerInsightsResponse(sureAndRight, luckyGuesses, sureButWrong, wrongGuesses, hintsUsed, mostHintsIn);
    }
}
