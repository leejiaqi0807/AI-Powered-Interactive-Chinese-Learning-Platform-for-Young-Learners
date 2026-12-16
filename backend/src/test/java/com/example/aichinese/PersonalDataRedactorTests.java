package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import com.example.aichinese.util.PersonalDataRedactor;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Unit coverage for the AI data-minimisation step (NFRSEC06): direct identifiers typed by a
 * learner are replaced before any text is sent to the external AI provider, while ordinary
 * learning content (numbers, prices, years, times, Chinese text) is left untouched.
 */
class PersonalDataRedactorTests {

    // The browser and the server must remove the same identifiers before either truncates the text.
    private record Example(String input, String expected) {}

    static Example[] redactionExamples() throws IOException {
        try (var stream = PersonalDataRedactorTests.class.getResourceAsStream("/personal-data-redaction.json")) {
            return new ObjectMapper().readValue(stream, Example[].class);
        }
    }

    @ParameterizedTest
    @MethodSource("redactionExamples")
    void redactsOnlyDirectIdentifiers(Example example) {
        assertThat(PersonalDataRedactor.redact(example.input())).isEqualTo(example.expected());
    }

    @Test
    void acceptsMailboxPunctuation() {
        String punctuation = "!#$%&'*+/=?^_`{|}~-";
        for (char symbol : punctuation.toCharArray()) {
            String input = "Write to mei" + symbol + "lin@school.example today.";
            assertThat(PersonalDataRedactor.redact(input)).as("local-part character %s", symbol)
                    .isEqualTo("Write to [EMAIL] today.");
        }
    }

    @Test
    void handlesNullAndEmptyInput() {
        assertThat(PersonalDataRedactor.redact(null)).isNull();
        assertThat(PersonalDataRedactor.redact("")).isEmpty();
    }

    @Test
    void handlesLongRepeatedDotLabelsLinearlyWithoutStackOverflow() {
        String longLabels = "a@" + "a.".repeat(3_000) + "!";
        long startNanos = System.nanoTime();
        assertThat(PersonalDataRedactor.redact(longLabels)).isEqualTo(longLabels);
        long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
        assertThat(elapsedMs).isLessThan(1_000L);
    }
}
