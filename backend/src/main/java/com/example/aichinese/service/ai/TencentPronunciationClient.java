package com.example.aichinese.service.ai;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Semaphore;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.springframework.stereotype.Component;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.entity.value.PronunciationFeedback;
import com.example.aichinese.entity.value.PronunciationFeedback.Issue;
import com.example.aichinese.entity.value.PronunciationFeedback.IssueKind;
import com.example.aichinese.entity.value.PronunciationFeedback.ToneComparison;
import com.example.aichinese.observability.Signals;
import com.example.aichinese.service.FileStorageService.PracticeUpload;
import com.example.aichinese.util.TextUtils;
import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/** Assesses the learner's completed recording using Tencent Cloud's New Age Mandarin engine. */
@Slf4j
@Component
@RequiredArgsConstructor
public class TencentPronunciationClient {

    static final String PROVIDER = "tencent-soe";
    private static final Pattern HANZI = Pattern.compile("\\p{IsHan}+");
    private static final Pattern OTHER_THAN_TEXT_AND_PAUSES = Pattern.compile("[^\\p{IsHan}，。！？；、,.!?;]");
    private static final int SENTENCE_MAX_CHARACTERS = 30;
    private static final int SINGLE_FRAME_MAX_SECONDS = 60;
    /** The page ends a recording after a minute by a timer, which fires only once a second while its tab is hidden. */
    private static final int LATE_STOP_SECONDS = 2;
    private static final int MAX_ISSUES = 3;
    private static final int MAX_CONCURRENT_ASSESSMENTS = 8;
    private static final long BULKHEAD_WAIT_SECONDS = 5L;
    private static final String SERVICE_PATH = "soe.cloud.tencent.com/soe/api/";
    /** How long the signed WebSocket URL stays valid ({@code expired} - {@code timestamp}). */
    private static final long SIGNATURE_VALIDITY_SECONDS = 300;
    // A word's MatchTag: read as expected, left out, or read as another sound (other values are not judged here).
    private static final int MATCH_TAG_MATCHED = 0;
    private static final int MATCH_TAG_OMITTED = 2;
    private static final int MATCH_TAG_MISPRONOUNCED = 3;

    private final com.example.aichinese.service.OutboundCostGuard guard;
    private final AiProperties properties;
    private final PracticeAudioDecoder decoder;
    private final TencentSoeSocket socket;
    private final ObjectMapper mapper;
    /** Caps concurrent long-running WebSocket streaming + PCM buffers to protect servlet threads and heap. */
    private final Semaphore assessmentBulkhead = new Semaphore(MAX_CONCURRENT_ASSESSMENTS);

    public enum Failure {
        INVALID_TARGET("Enter the Mandarin target in Chinese characters.", "Invalid pronunciation target."),
        UNREADABLE_AUDIO("This audio file could not be read. Choose another file or record again.",
                "The audio upload could not be decoded."),
        AUDIO_TOO_LONG("Choose a recording of five minutes or less.", "The recording was longer than 300 seconds."),
        NO_SPEECH("SparkBot couldn't hear any speech in this recording. Record it again a little closer to the microphone.",
                "The pronunciation service detected no speech."),
        NO_MATCH("We could not match this recording to the target. Read the target aloud and try again.",
                "The pronunciation service could not match the audio to the reference."),
        DECODER_UNAVAILABLE(AiExecutionResult.UNAVAILABLE_MESSAGE,
                "The audio decoder could not start or did not finish in time. Check FFmpeg on the backend."),
        AUTHENTICATION(AiExecutionResult.UNAVAILABLE_MESSAGE,
                "Tencent pronunciation authentication failed. Check the account AppID and CAM key permissions."),
        SERVICE_DISABLED(AiExecutionResult.UNAVAILABLE_MESSAGE,
                "Tencent New Age pronunciation is not enabled for this account AppID."),
        ACCOUNT_LIMIT(AiExecutionResult.UNAVAILABLE_MESSAGE,
                "Tencent pronunciation quota or billing is preventing new assessments."),
        PROVIDER_FAILURE(AiExecutionResult.UNAVAILABLE_MESSAGE, "Tencent pronunciation assessment failed.");

        final String message;
        final String summary;

        Failure(String message, String summary) {
            this.message = message;
            this.summary = summary;
        }
    }

    /** The Tencent account of one assessment: the CAM SecretId and SecretKey and the SOE AppID. */
    public record Credentials(String secretId, String secretKey, String appId) {

        boolean complete() {
            return secretId != null && secretKey != null && appId != null
                    && AiProperties.SOE_APP_ID.matcher(appId).matches();
        }

        @Override
        public String toString() {
            return "Credentials[appId=" + appId + "]";
        }
    }

    public record Assessment(Integer score, PronunciationFeedback feedback, Failure failure) {

        public static Assessment failed(Failure failure) {
            return new Assessment(null, null, failure);
        }
    }

    /** A target the assessment takes: Chinese characters, and no letters or digits of another script. */
    public static boolean acceptsTarget(String target) {
        return HANZI.matcher(target).find() && target.codePoints().noneMatch(TextUtils::isNonHanLetterOrDigit);
    }

    /** Assesses {@code upload} with the account the pronunciation check resolved to ({@link AiAvailabilityService}). */
    public Assessment assess(long actor, Credentials credentials, PracticeUpload upload, String target) {
        if (!acceptsTarget(target)) {
            return Assessment.failed(Failure.INVALID_TARGET);
        }
        String reference = OTHER_THAN_TEXT_AND_PAUSES.matcher(target).replaceAll("");
        if (credentials == null || !credentials.complete()) {
            return Assessment.failed(Failure.PROVIDER_FAILURE);
        }
        boolean acquired;
        try {
            acquired = assessmentBulkhead.tryAcquire(BULKHEAD_WAIT_SECONDS, TimeUnit.SECONDS);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return Assessment.failed(Failure.PROVIDER_FAILURE);
        }
        if (!acquired) {
            log.warn("Tencent pronunciation assessment rejected: concurrent assessment limit ({}) reached.",
                    MAX_CONCURRENT_ASSESSMENTS);
            return Assessment.failed(Failure.PROVIDER_FAILURE);
        }
        try {
            byte[] pcm = withoutLateStop(decoder.pcm(upload));
            boolean recordingMode = pcm.length <= SINGLE_FRAME_MAX_SECONDS * PracticeAudioDecoder.BYTES_PER_SECOND;
            boolean paragraph = !recordingMode || reference.codePointCount(0, reference.length()) > SENTENCE_MAX_CHARACTERS;
            URI uri = signedUri(credentials, reference, paragraph, recordingMode, Instant.now().getEpochSecond(),
                    ThreadLocalRandom.current().nextInt(1, Integer.MAX_VALUE), UUID.randomUUID().toString());
            try (var permit = guard.speech(actor, reference, pcm, paragraph)) {
                if (!permit.allowed()) return Assessment.failed(Failure.ACCOUNT_LIMIT);
                var result = requestAssessment(uri, pcm, recordingMode, reference);
                switch (result.failure()) {
                    case ACCOUNT_LIMIT, AUTHENTICATION, SERVICE_DISABLED -> permit.upstreamRejected();
                    case PROVIDER_FAILURE -> permit.complete(false);
                    case null, default -> permit.complete(true);
                }
                return result;
            }
        } catch (PracticeAudioDecoder.DecodeException exception) {
            return Assessment.failed(exception.failure());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return Assessment.failed(Failure.PROVIDER_FAILURE);
        } catch (ExecutionException exception) {
            return executionFailure(exception);
        } catch (GeneralSecurityException | JacksonException | TimeoutException exception) {
            return providerFailure(exception);
        } finally {
            assessmentBulkhead.release();
        }
    }

    /** Measure the actual upstream operation, excluding local rejections, decoding and reservation. */
    private Assessment requestAssessment(URI uri, byte[] pcm, boolean recordingMode, String reference)
            throws InterruptedException, ExecutionException, TimeoutException {
        long started = Signals.begin("speech");
        String outcome = "error";
        try {
            var json = socket.assess(uri, pcm, recordingMode, properties.getTimeoutSeconds());
            var reply = mapper.treeToValue(json, ProviderReply.class);
            var result = readAssessment(reply, reference);
            outcome = result.failure() == null ? "ok" : "invalid";
            return result;
        } catch (InterruptedException failure) {
            outcome = "cancelled";
            throw failure;
        } catch (TimeoutException failure) {
            outcome = "timeout";
            throw failure;
        } catch (ExecutionException failure) {
            if (failure.getCause() instanceof TencentSoeSocket.ServiceFailure service) {
                outcome = switch (serviceFailure(service.code())) {
                    case ACCOUNT_LIMIT, AUTHENTICATION -> "rejected";
                    case SERVICE_DISABLED -> "unavailable";
                    case UNREADABLE_AUDIO, AUDIO_TOO_LONG, NO_SPEECH -> "invalid";
                    default -> "error";
                };
            } else {
                outcome = Signals.outcome(failure);
            }
            throw failure;
        } catch (JacksonException failure) {
            outcome = "invalid";
            throw failure;
        } finally {
            Signals.end("speech", started, outcome);
        }
    }

    /** A recording a moment over a minute is assessed as one of a minute: longer audio is relayed at playback speed. */
    private static byte[] withoutLateStop(byte[] pcm) {
        int minute = SINGLE_FRAME_MAX_SECONDS * PracticeAudioDecoder.BYTES_PER_SECOND;
        return pcm.length > minute && pcm.length <= minute + LATE_STOP_SECONDS * PracticeAudioDecoder.BYTES_PER_SECOND
                ? Arrays.copyOf(pcm, minute) : pcm;
    }

    private static Assessment executionFailure(ExecutionException exception) {
        Throwable cause = exception.getCause();
        if (cause instanceof Error error) {
            throw error;
        }
        if (cause instanceof TencentSoeSocket.ServiceFailure service) {
            log.warn("Tencent pronunciation assessment returned code {}.", service.code());
            return Assessment.failed(serviceFailure(service.code()));
        }
        if (cause instanceof TencentSoeSocket.ProtocolFailure protocol) {
            log.warn("Tencent pronunciation assessment protocol failure: {}.", protocol.reason());
            return Assessment.failed(Failure.PROVIDER_FAILURE);
        }
        return providerFailure(cause);
    }

    /** Logs the failure's type only: its text can include the signed URL or the learner's reference text. */
    private static Assessment providerFailure(Throwable failure) {
        log.warn("Tencent pronunciation assessment failed with exception type {}.", failure.getClass().getSimpleName());
        return Assessment.failed(Failure.PROVIDER_FAILURE);
    }

    private static Failure serviceFailure(int code) {
        return switch (code) {
            case 4002 -> Failure.AUTHENTICATION;
            case 4003 -> Failure.SERVICE_DISABLED;
            case 4004, 4005 -> Failure.ACCOUNT_LIMIT;
            case 4007, 4107 -> Failure.UNREADABLE_AUDIO;
            case 4014, 4106 -> Failure.AUDIO_TOO_LONG;
            case 4105, 4108 -> Failure.NO_SPEECH;
            default -> Failure.PROVIDER_FAILURE;
        };
    }

    URI signedUri(Credentials credentials, String reference, boolean paragraph, boolean recordingMode, long issuedAt,
            int nonce, String voiceId) throws GeneralSecurityException {
        var query = new TreeMap<>(Map.of(
                "eval_mode", paragraph ? "2" : "1",
                "expired", Long.toString(issuedAt + SIGNATURE_VALIDITY_SECONDS),
                "nonce", Integer.toString(nonce),
                "rec_mode", recordingMode ? "1" : "0",
                "ref_text", paragraph ? reference : "{::cmd{F_TDET=true}}" + reference,
                "score_coeff", "2.0",
                "secretid", credentials.secretId(),
                "server_engine_type", "16k_zh",
                "timestamp", Long.toString(issuedAt),
                "voice_format", "0"));
        query.put("voice_id", voiceId);
        String path = SERVICE_PATH + credentials.appId();
        String plainQuery = query.entrySet().stream().map(entry -> entry.getKey() + "=" + entry.getValue())
                .collect(Collectors.joining("&"));
        Mac mac = Mac.getInstance("HmacSHA1"); // The Tencent WebSocket signing protocol specifies HMAC-SHA1.
        mac.init(new SecretKeySpec(credentials.secretKey().getBytes(StandardCharsets.UTF_8), "HmacSHA1"));
        String signature = Base64.getEncoder().encodeToString(mac.doFinal((path + "?" + plainQuery).getBytes(StandardCharsets.UTF_8)));
        String encodedQuery = query.entrySet().stream().map(entry -> encode(entry.getKey()) + "=" + encode(entry.getValue()))
                .collect(Collectors.joining("&"));
        return URI.create("wss://" + path + "?" + encodedQuery + "&signature=" + encode(signature));
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }

    private static Assessment readAssessment(ProviderReply reply, String reference) {
        if (Double.valueOf(-1).equals(reply.accuracy())) {
            return Assessment.failed(Failure.NO_MATCH);
        }
        Integer score = percent(reply.score(), 100);
        if (score == null) {
            return Assessment.failed(Failure.PROVIDER_FAILURE);
        }
        return new Assessment(score, feedback(reply, reference), null);
    }

    private static PronunciationFeedback feedback(ProviderReply reply, String reference) {
        List<Issue> issues = new ArrayList<>();
        List<ToneComparison> toneComparisons = new ArrayList<>();
        Word[] words = reply.words();
        for (int index = 0; words != null && index < words.length; index++) {
            Word word = words[index];
            if (word == null) {
                continue;
            }
            String text = targetWord(word, reference);
            if (text == null) {
                continue;
            }
            int tag = word.tag();
            ToneComparison comparison = toneComparison(tag, word.tone(), text);
            if (comparison != null) {
                Word next = index + 1 < words.length ? words[index + 1] : null;
                if (comparison.expectedTone() != comparison.detectedTone()
                        && possibleSandhi(text, comparison, next, reference)) {
                    continue;
                }
                toneComparisons.add(comparison);
            }
            if (issues.size() < MAX_ISSUES) {
                Issue issue = issue(tag, text, comparison);
                if (issue != null) {
                    issues.add(issue);
                }
            }
        }
        return new PronunciationFeedback(percent(reply.accuracy(), 100), percent(reply.fluency(), 1),
                percent(reply.completion(), 1), issues, toneComparisons);
    }

    private static ToneComparison toneComparison(int tag, Tone tone, String text) {
        if ((tag == MATCH_TAG_MATCHED || tag == MATCH_TAG_MISPRONOUNCED) && tone != null
                && Boolean.TRUE.equals(tone.valid()) && recognizedTone(tone.reference()) && recognizedTone(tone.detected())) {
            return new ToneComparison(text, tone.reference().intValue(), tone.detected().intValue());
        }
        return null;
    }

    private static Issue issue(int tag, String text, ToneComparison comparison) {
        if (tag == MATCH_TAG_OMITTED) {
            return new Issue(text, IssueKind.OMITTED, null, null);
        }
        if (comparison != null && comparison.expectedTone() != comparison.detectedTone()) {
            return new Issue(text, IssueKind.TONE_MISMATCH, comparison.expectedTone(), comparison.detectedTone());
        }
        return tag == MATCH_TAG_MISPRONOUNCED ? new Issue(text, IssueKind.MISPRONOUNCED, null, null) : null;
    }

    private static String targetWord(Word word, String reference) {
        String text = word.reference();
        if (text == null || text.isBlank()) {
            text = word.text();
        }
        return text != null && HANZI.matcher(text).matches() && reference.contains(text) ? text : null;
    }

    /** A lexical reference tone can differ from the expected sound in a phrase such as 你好, 不是, or 一起. */
    private static boolean possibleSandhi(String text, ToneComparison comparison, Word next, String reference) {
        String nextText = next == null ? null : targetWord(next, reference);
        if (nextText == null || !reference.contains(text + nextText)) {
            return false;
        }
        int expected = comparison.expectedTone();
        int detected = comparison.detectedTone();
        Double nextRef = next.tone() == null ? null : next.tone().reference();
        if (text.equals("不")) {
            return expected == 4 && detected == 2 && (nextRef == null || nextRef == 4);
        }
        if (text.equals("一")) {
            if (expected != 1) {
                return false;
            }
            if (nextRef == null) {
                return detected == 2 || detected == 4;
            }
            return nextRef == 4 ? detected == 2 : recognizedTone(nextRef) && detected == 4;
        }
        return expected == 3 && detected == 2 && nextRef != null && nextRef == 3;
    }

    private static boolean recognizedTone(Double tone) {
        return tone != null && tone >= 1 && tone <= 4 && tone == tone.intValue();
    }

    private static Integer percent(Double value, int scale) {
        if (value == null || !Double.isFinite(value) || value < 0 || value > scale) {
            return null;
        }
        // Round decimal measurements once, so a ratio such as 0.145 is reported as 15%.
        return BigDecimal.valueOf(value).movePointRight(2)
                .divide(BigDecimal.valueOf(scale), 0, RoundingMode.HALF_UP).intValueExact();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record ProviderReply(
            @JsonProperty("SuggestedScore") Double score,
            @JsonProperty("PronAccuracy") Double accuracy,
            @JsonProperty("PronFluency") Double fluency,
            @JsonProperty("PronCompletion") Double completion,
            @JsonProperty("Words") Word[] words) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Word(
            @JsonProperty("Word") String text,
            @JsonProperty("ReferenceWord") String reference,
            @JsonProperty("MatchTag") @JsonAlias("Tag") Double matchTag,
            @JsonProperty("Tone") Tone tone) {

        // Binding directly to Integer would silently turn 2.4 into an omission.
        int tag() {
            return matchTag != null && matchTag == matchTag.intValue() ? matchTag.intValue() : -1;
        }
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Tone(
            @JsonProperty("Valid") Boolean valid,
            @JsonProperty("RefTone") Double reference,
            @JsonProperty("HypothesisTone") @JsonAlias("HypTone") Double detected) {
    }
}
