package com.example.aichinese.service.account;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.when;

import java.time.Duration;

import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpHeaders;

import com.example.aichinese.dto.auth.LoginRequest;
import com.example.aichinese.exception.RetryLaterException;
import com.example.aichinese.security.LoginAttemptLimiter;

@ExtendWith(MockitoExtension.class)
class AuthRetryAfterTests {

    @Mock
    private LoginAttemptLimiter limiter;
    @InjectMocks
    private AuthService auth;

    @ParameterizedTest
    @CsvSource({"1,1", "2000000000,2", "2000000001,3"})
    void retryHeaderCoversTheWholeRemainingWait(long nanos, String seconds) {
        LoginRequest login = new LoginRequest("student@example.com", "test-password", true);
        String clientIp = "127.0.0.1";
        when(limiter.retryAfter(login.email(), clientIp)).thenReturn(Duration.ofNanos(nanos));

        assertThatThrownBy(() -> auth.login(login, clientIp))
                .isInstanceOfSatisfying(RetryLaterException.class, error ->
                        assertThat(error.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo(seconds));
    }
}
