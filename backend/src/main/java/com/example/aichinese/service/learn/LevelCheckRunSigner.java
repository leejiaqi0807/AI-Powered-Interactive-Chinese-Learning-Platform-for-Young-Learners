package com.example.aichinese.service.learn;

import static org.springframework.http.HttpStatus.BAD_REQUEST;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.stream.Collectors;

import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.SecurityProperties;
import com.example.aichinese.dto.learn.LevelCheckNextRequest;
import com.example.aichinese.dto.learn.LevelCheckNextRequest.Answer;
import com.example.aichinese.dto.learn.LevelCheckNextResponse;
import com.example.aichinese.entity.enums.LevelCheckLevel;
import com.example.aichinese.entity.enums.LevelCheckSkill;
import com.example.aichinese.entity.enums.MandarinLevel;

/**
 * Signs the adaptive level-check transcript so each step and the final plan placement can verify that the answers
 * belong to this learner, started from this level, followed a sequence of questions issued by the server for this run,
 * and stay valid within {@link #RUN_TTL}. Each token binds the server's marks and the next question via HMAC.
 * A change to the grading rules or transcript format requires a new version.
 * The database stores the highest counted step for statistics.
 */
@Component
class LevelCheckRunSigner {

    private static final String KEY_PURPOSE = "MandarinSpark level check run v2";
    private static final String VERSION = "v2";
    /** The choice of a listening question whose audio did not play ("-" is "I don't know yet"). */
    private static final String UNHEARD = "~";
    static final Duration RUN_TTL = Duration.ofHours(24);
    /** How far in the future a token's issue time may be (clock skew between servers). */
    private static final long MAX_CLOCK_SKEW_SECONDS = 60;

    private final HmacSigner signer;
    private final LearnClock clock;

    LevelCheckRunSigner(SecurityProperties securityProperties, LearnClock clock) {
        this.signer = HmacSigner.forPurpose(securityProperties, KEY_PURPOSE);
        this.clock = clock;
    }

    /** The marks as issued. A listening question skipped because its audio failed carries no evidence. */
    record Grade(Answer answer, LevelCheckSkill skill, LevelCheckLevel level, boolean correct) {
        boolean counted() {
            return !answer.audioFailed();
        }
    }

    /** Verified state of an in-progress or completed level check run. */
    record RunState(String runId, List<Grade> grades, Long nextQuestionId, String questionSignature) {
        boolean done() {
            return nextQuestionId == null;
        }

        List<Answer> answered() {
            return grades.stream().map(Grade::answer).toList();
        }
    }

    /**
     * Bind exactly what the learner saw plus its band and answer key. A keyed signature keeps the correct id
     * private. Withdrawal alone, explanations and the live answer counters do not change the question.
     */
    String questionSignature(LevelCheckNextResponse.Question question, LevelCheckLevel level, Long correctId) {
        var content = new StringBuilder("question|").append(question.id()).append('|').append(level)
                .append('|').append(question.skill()).append('|').append(correctId);
        appendText(content, question.prompt());
        appendText(content, question.hanzi());
        appendText(content, question.pinyin());
        appendText(content, question.audioText());
        for (var option : question.options()) {
            content.append('|').append(option.id());
            appendText(content, option.text());
        }
        return signer.sign(content.toString());
    }

    private static void appendText(StringBuilder content, String value) {
        if (value == null) {
            content.append("|-");
        } else {
            content.append('|').append(value.length()).append(':').append(value);
        }
    }

    String sign(
            Long studentId,
            MandarinLevel startLevel,
            String runId,
            List<Grade> grades,
            Long nextQuestionId,
            String questionSignature) {
        long issuedAt = clock.now().getEpochSecond();
        String encodedAnswers = grades.stream()
                .map(g -> g.answer().questionId() + ":" + choice(g.answer())
                        + ":" + g.skill() + ":" + g.level() + ":" + (g.correct() ? "1" : "0"))
                .collect(Collectors.joining(","));
        String rawPayload = studentId
                + "|" + startLevel.name()
                + "|" + runId
                + "|" + encodedAnswers
                + "|" + (nextQuestionId == null ? "-" : nextQuestionId)
                + "|" + (questionSignature == null ? "-" : questionSignature)
                + "|" + issuedAt;
        String payload = Base64.getUrlEncoder().withoutPadding()
                .encodeToString(rawPayload.getBytes(StandardCharsets.UTF_8));
        String signed = VERSION + "." + payload;
        return signed + "." + signer.sign(signed);
    }

    RunState verify(Long studentId, MandarinLevel expectedStartLevel, String token) {
        String[] parts = token == null ? new String[0] : token.split("\\.", -1);
        if (parts.length != 3 || !VERSION.equals(parts[0]) || !signer.matches(parts[0] + "." + parts[1], parts[2])) {
            throw restart();
        }
        // The signature proves that sign() wrote these fields. Only whose run it is and its age are left to check.
        String[] fields = new String(Base64.getUrlDecoder().decode(parts[1]), StandardCharsets.UTF_8).split("\\|", -1);
        long issuedAt = Long.parseLong(fields[6]);
        long now = clock.now().getEpochSecond();
        if (!studentId.equals(Long.valueOf(fields[0])) || expectedStartLevel != MandarinLevel.valueOf(fields[1])
                || issuedAt > now + MAX_CLOCK_SKEW_SECONDS || now - issuedAt > RUN_TTL.toSeconds()) {
            throw restart();
        }
        Long nextQuestionId = "-".equals(fields[4]) ? null : Long.valueOf(fields[4]);
        String questionSignature = "-".equals(fields[5]) ? null : fields[5];
        return new RunState(fields[2], parseGrades(fields[3]), nextQuestionId, questionSignature);
    }

    private static String choice(Answer answer) {
        if (answer.audioFailed()) {
            return UNHEARD;
        }
        return answer.optionId() == null ? "-" : answer.optionId().toString();
    }

    private static List<Grade> parseGrades(String encoded) {
        if (encoded.isEmpty()) {
            return List.of();
        }
        return Arrays.stream(encoded.split(",")).map(entry -> {
            String[] fields = entry.split(":");
            boolean audioFailed = UNHEARD.equals(fields[1]);
            Long optionId = audioFailed || "-".equals(fields[1]) ? null : Long.valueOf(fields[1]);
            return new Grade(new Answer(Long.valueOf(fields[0]), optionId, audioFailed),
                    LevelCheckSkill.valueOf(fields[2]), LevelCheckLevel.valueOf(fields[3]), "1".equals(fields[4]));
        }).toList();
    }

    static ResponseStatusException restart() {
        return new ResponseStatusException(BAD_REQUEST, LevelCheckNextRequest.RESTART_MESSAGE);
    }
}
