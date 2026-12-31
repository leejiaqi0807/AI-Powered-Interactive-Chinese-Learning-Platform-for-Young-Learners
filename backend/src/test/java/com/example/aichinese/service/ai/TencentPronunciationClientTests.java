package com.example.aichinese.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.same;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.net.ConnectException;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.ExecutionException;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import com.example.aichinese.config.AiProperties;
import com.example.aichinese.entity.value.PronunciationFeedback;
import com.example.aichinese.entity.value.PronunciationFeedback.Issue;
import com.example.aichinese.entity.value.PronunciationFeedback.IssueKind;
import com.example.aichinese.entity.value.PronunciationFeedback.ToneComparison;
import com.example.aichinese.observability.Signals;
import com.example.aichinese.service.FileStorageService.PracticeUpload;
import com.example.aichinese.service.ai.TencentPronunciationClient.Failure;
import tools.jackson.databind.ObjectMapper;

class TencentPronunciationClientTests {

    private static final PracticeUpload RECORDING = new PracticeUpload(new byte[] { 1, 2 }, "audio/webm");
    private final AiProperties properties = new AiProperties();
    private final PracticeAudioDecoder decoder = mock(PracticeAudioDecoder.class);
    private final TencentSoeSocket socket = mock(TencentSoeSocket.class);
    private final ObjectMapper mapper = new ObjectMapper();
    private final TencentPronunciationClient client = new TencentPronunciationClient(com.example.aichinese.support.FixtureSupport.noBilling(), properties, decoder, socket, mapper);

    @Test
    void signsTheNewAgeWebSocketUrlAndEscapesTheReferenceAndSignature() throws Exception {
        URI signed = client.signedUri(credentials(), "山，你好吗？谢", false, true, 1700000000, 1234, "test-voice");

        assertThat(signed.getScheme()).isEqualTo("wss");
        assertThat(signed.getHost()).isEqualTo("soe.cloud.tencent.com");
        assertThat(signed.getPath()).isEqualTo("/soe/api/1251234567");
        assertThat(signed.getQuery()).contains("ref_text={::cmd{F_TDET=true}}山，你好吗？谢", "rec_mode=1");
        assertThat(signed.getRawQuery()).contains("signature=WdIG7pSeKWKjokBN%2BV2n%2BCKG27g%3D");
        assertThat(signed.getRawQuery()).doesNotContain("test-secret-key");
    }

    @Test
    void sendsThePcmAndUsesOnlyValidAcousticEvidence() throws Exception {
        byte[] pcm = { 1, 2, 3, 4 };
        when(decoder.pcm(RECORDING)).thenReturn(pcm);
        when(socket.assess(any(), same(pcm), eq(true), eq(30))).thenReturn(mapper.readTree("""
                {"PronAccuracy":84.4,"PronFluency":0.8,"PronCompletion":0.75,"SuggestedScore":79.1,"Words":[
                  {"Word":"山","MatchTag":0,"Tone":{"Valid":true,"RefTone":1,"HypothesisTone":4}},
                  {"Word":"你","MatchTag":3,"Tone":{"Valid":true,"RefTone":3,"HypTone":2}},
                  {"Word":"好","MatchTag":0,"Tone":{"Valid":true,"RefTone":3,"HypothesisTone":3}},
                  {"Word":"吗","MatchTag":0,"Tone":{"Valid":false,"RefTone":1,"HypothesisTone":4}},
                  {"ReferenceWord":"谢","Word":"*","MatchTag":2},
                  {"Word":"个人信息","MatchTag":3}]}
                """));

        long ok = Signals.count("speech", "ok");
        var result = client.assess(12L, credentials(), RECORDING, "山，你好吗？谢");

        assertThat(Signals.count("speech", "ok")).isEqualTo(ok + 1);
        assertThat(result.failure()).isNull();
        assertThat(result.score()).isEqualTo(79);
        assertThat(result.feedback().accuracy()).isEqualTo(84);
        assertThat(result.feedback().fluency()).isEqualTo(80);
        assertThat(result.feedback().completeness()).isEqualTo(75);
        assertThat(result.feedback().issues()).containsExactly(
                new Issue("山", IssueKind.TONE_MISMATCH, 1, 4), new Issue("谢", IssueKind.OMITTED, null, null));
        assertThat(result.feedback().toneComparisons()).containsExactly(
                new ToneComparison("山", 1, 4), new ToneComparison("好", 3, 3));
        var sent = ArgumentCaptor.forClass(URI.class);
        verify(socket).assess(sent.capture(), same(pcm), eq(true), eq(30));
        assertThat(sent.getValue().getQuery()).contains("eval_mode=1", "server_engine_type=16k_zh", "voice_format=0");
    }

    @Test
    void ignoresFractionalTagsAndTonesWithoutLosingTheValidPartsOfTheReply() throws Exception {
        var result = assess("山水风月", """
                {"SuggestedScore":80,"PronFluency":0.145,"PronCompletion":1.00000001,"Words":[
                  {"Word":"山","MatchTag":2.4},
                  {"Word":"水","MatchTag":0,"Tone":{"Valid":true,"RefTone":3,"HypTone":1.9}},
                  {"Word":"风","Tag":0,"Tone":{"Valid":true,"RefTone":1.5,"HypTone":4}},
                  {"Word":"月","MatchTag":0.0,"Tone":{"Valid":true,"RefTone":4.0,"HypTone":2}}]}
                """);

        assertThat(result.score()).isEqualTo(80);
        assertThat(result.feedback().issues()).containsExactly(new Issue("月", IssueKind.TONE_MISMATCH, 4, 2));
        assertThat(result.feedback().toneComparisons()).containsExactly(new ToneComparison("月", 4, 2));
        assertThat(result.feedback().fluency()).isEqualTo(15);
        assertThat(result.feedback().completeness()).isNull();
    }

    @ParameterizedTest
    @CsvSource({ "不是,4,2,4,true", "不要,4,1,4,false", "一起,1,4,3,true", "一个,1,2,4,true", "一天,1,2,1,false" })
    void onlySuppressesAToneDifferenceThatFitsTheFollowingSyllable(
            String target, int expected, int detected, int nextTone, boolean sandhi) throws Exception {
        String first = target.substring(0, 1);
        var result = assess(target, """
                {"SuggestedScore":87,"Words":[
                  {"Word":"%s","MatchTag":0,"Tone":{"Valid":true,"RefTone":%d,"HypTone":%d}},
                  {"Word":"%s","MatchTag":0,"Tone":{"Valid":true,"RefTone":%d,"HypTone":%d}}]}
                """.formatted(first, expected, detected, target.substring(1), nextTone, nextTone));

        var feedback = result.feedback();
        if (sandhi) {
            assertThat(feedback.issues()).isEmpty();
            assertThat(feedback.toneComparisons()).containsExactly(new ToneComparison(target.substring(1), nextTone, nextTone));
        } else {
            assertThat(feedback.issues()).containsExactly(new Issue(first, IssueKind.TONE_MISMATCH, expected, detected));
            assertThat(feedback.toneComparisons()).hasSize(2);
        }
    }

    @ParameterizedTest
    @CsvSource({ "100.000001,75,PROVIDER_FAILURE", "-1,90,PROVIDER_FAILURE", "null,90,PROVIDER_FAILURE", "0,-1,NO_MATCH" })
    void neverReportsAScoreForInvalidOrUnmatchedAudio(String score, int accuracy, Failure expected) throws Exception {
        var result = assess("你好", """
                {"SuggestedScore":%s,"PronAccuracy":%d}
                """.formatted(score, accuracy));
        assertThat(result).isEqualTo(TencentPronunciationClient.Assessment.failed(expected));
    }

    private TencentPronunciationClient.Assessment assess(String target, String reply) throws Exception {
        when(decoder.pcm(RECORDING)).thenReturn(new byte[] { 1, 2 });
        when(socket.assess(any(), any(), eq(true), eq(30))).thenReturn(mapper.readTree(reply));
        return client.assess(12L, credentials(), RECORDING, target);
    }

    @Test
    void savedFeedbackReadsBackAsItWasWritten() throws Exception {
        var feedback = new PronunciationFeedback(84, null, 75,
                List.of(new Issue("山", IssueKind.TONE_MISMATCH, 1, 4)), List.of(new ToneComparison("山", 1, 4)));

        assertThat(mapper.readValue(mapper.writeValueAsString(feedback), PronunciationFeedback.class)).isEqualTo(feedback);
    }

    /** The page's own recording, stopped by a timer that was half a second late, keeps its tones and its quick answer. */
    @Test
    void assessesARecordingAMomentOverAMinuteAsOneOfAMinute() throws Exception {
        when(decoder.pcm(RECORDING)).thenReturn(new byte[60 * PracticeAudioDecoder.BYTES_PER_SECOND + 16_000]);
        when(socket.assess(any(), any(), eq(true), eq(30))).thenReturn(mapper.readTree("""
                {"PronAccuracy":84.4,"PronFluency":0.8,"PronCompletion":0.75,"SuggestedScore":79.1,"Words":[]}
                """));

        assertThat(client.assess(12L, credentials(), RECORDING, "你好").score()).isEqualTo(79);

        var sent = ArgumentCaptor.forClass(byte[].class);
        verify(socket).assess(any(), sent.capture(), eq(true), eq(30));
        assertThat(sent.getValue()).hasSize(60 * PracticeAudioDecoder.BYTES_PER_SECOND);
    }

    @Test
    void streamsLongUploadsInParagraphModeAndReportsCloudFailures() throws Exception {
        byte[] longClip = new byte[62 * PracticeAudioDecoder.BYTES_PER_SECOND + Short.BYTES];
        when(decoder.pcm(RECORDING)).thenReturn(longClip);
        when(socket.assess(any(), same(longClip), eq(false), eq(30)))
                .thenThrow(new ExecutionException(new TencentSoeSocket.ServiceFailure(4105)));

        String target = "我们去学校。".repeat(7);
        var result = client.assess(12L, credentials(), RECORDING, target);

        assertThat(result.failure()).isEqualTo(Failure.NO_SPEECH);
        assertThat(result.score()).isNull();
        var sent = ArgumentCaptor.forClass(URI.class);
        verify(socket).assess(sent.capture(), same(longClip), eq(false), eq(30));
        String query = URLDecoder.decode(sent.getValue().getRawQuery(), StandardCharsets.UTF_8);
        assertThat(query).contains("eval_mode=2", "rec_mode=0", "ref_text=" + target).doesNotContain("F_TDET");
    }

    @ParameterizedTest
    @CsvSource({
            "4002,AUTHENTICATION", "4003,SERVICE_DISABLED", "4004,ACCOUNT_LIMIT", "4005,ACCOUNT_LIMIT",
            "4007,UNREADABLE_AUDIO", "4107,UNREADABLE_AUDIO", "4014,AUDIO_TOO_LONG", "4106,AUDIO_TOO_LONG",
            "4108,NO_SPEECH", "9999,PROVIDER_FAILURE"
    })
    void distinguishesAudioProblemsFromUnavailableService(int code, Failure expected) throws Exception {
        when(decoder.pcm(RECORDING)).thenReturn(new byte[] { 1, 2 });
        when(socket.assess(any(), any(), eq(true), eq(30)))
                .thenThrow(new ExecutionException(new TencentSoeSocket.ServiceFailure(code)));

        String outcome = switch (expected) {
            case ACCOUNT_LIMIT, AUTHENTICATION -> "rejected";
            case SERVICE_DISABLED -> "unavailable";
            case PROVIDER_FAILURE -> "error";
            default -> "invalid";
        };
        long before = Signals.count("speech", outcome);
        assertThat(client.assess(12L, credentials(), RECORDING, "你好"))
                .isEqualTo(TencentPronunciationClient.Assessment.failed(expected));
        assertThat(Signals.count("speech", outcome)).isEqualTo(before + 1);
    }

    @Test
    void socketDeadlineIsObservableWithoutAnExternalRequest() throws Exception {
        when(decoder.pcm(RECORDING)).thenReturn(new byte[] { 1, 2 });
        when(socket.assess(any(), any(), eq(true), eq(30))).thenThrow(new java.util.concurrent.TimeoutException());
        long before = Signals.count("speech", "timeout");
        assertThat(client.assess(12L, credentials(), RECORDING, "你好").failure()).isEqualTo(Failure.PROVIDER_FAILURE);
        assertThat(Signals.count("speech", "timeout")).isEqualTo(before + 1);
    }

    @Test
    void returnsTheDecoderFailureWithoutOpeningAConnection() throws Exception {
        when(decoder.pcm(RECORDING)).thenThrow(new PracticeAudioDecoder.DecodeException(Failure.UNREADABLE_AUDIO));

        long before = Signals.count("speech", "invalid");
        assertThat(client.assess(12L, credentials(), RECORDING, "你好").failure()).isEqualTo(Failure.UNREADABLE_AUDIO);
        assertThat(Signals.count("speech", "invalid")).isEqualTo(before);
        verifyNoInteractions(socket);
    }

    /** A connection that fails (here a refused handshake) is a provider failure, logged by its type alone. */
    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void aFailedConnectionIsAProviderFailureLoggedByItsTypeOnly(CapturedOutput output) throws Exception {
        when(decoder.pcm(RECORDING)).thenReturn(new byte[] { 1, 2 });
        when(socket.assess(any(), any(), eq(true), eq(30))).thenThrow(new ExecutionException(
                new ConnectException("Connection refused: wss://soe.cloud.tencent.com/soe/api/1?ref_text=谢谢")));

        var result = client.assess(12L, credentials(), RECORDING, "谢谢");

        assertThat(result.failure()).isEqualTo(Failure.PROVIDER_FAILURE);
        assertThat(output).contains("Tencent pronunciation assessment failed with exception type ConnectException.")
                .doesNotContain("ref_text");
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void protocolFailureLogsReasonInsteadOfFakeNegativeTencentCode(CapturedOutput output) throws Exception {
        when(decoder.pcm(RECORDING)).thenReturn(new byte[] { 1, 2 });
        when(socket.assess(any(), any(), eq(true), eq(30)))
                .thenThrow(new ExecutionException(new TencentSoeSocket.ProtocolFailure("closed_early")));

        var result = client.assess(12L, credentials(), RECORDING, "谢谢");

        assertThat(result.failure()).isEqualTo(Failure.PROVIDER_FAILURE);
        assertThat(output).contains("Tencent pronunciation assessment protocol failure: closed_early.")
                .doesNotContain("returned code -1");
    }

    @Test
    void requiresTheNumericAccountAppIdBeforeDecoding() {
        var businessApp = new TencentPronunciationClient.Credentials("test-secret-id", "test-secret-key", "business-app");
        assertThat(client.assess(1L, businessApp, RECORDING, "你好").failure())
                .isEqualTo(Failure.PROVIDER_FAILURE);
        assertThat(client.assess(1L, null, RECORDING, "你好").failure())
                .isEqualTo(Failure.PROVIDER_FAILURE);
        assertThat(businessApp.toString()).doesNotContain("test-secret-key", "test-secret-id");
        verifyNoInteractions(decoder, socket);
    }

    /** The account the pronunciation check resolved to (server configuration or the admin AI providers page). */
    private static TencentPronunciationClient.Credentials credentials() {
        return new TencentPronunciationClient.Credentials("test-secret-id", "test-secret-key", "1251234567");
    }

    @Test
    void rejectsMixedReferenceMarkupBeforeDecoding() {
        var result = client.assess(12L, credentials(), RECORDING, "你好 {::cmd{F_TDET=false}}");

        assertThat(result.failure()).isEqualTo(Failure.INVALID_TARGET);
        verifyNoInteractions(decoder, socket);
    }
}
