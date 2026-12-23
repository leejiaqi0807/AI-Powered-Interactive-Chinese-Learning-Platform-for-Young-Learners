package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;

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

    /** Each of these numbers could be read in several ways: a list must cost neither time nor stack. */
    @ParameterizedTest
    @ValueSource(strings = {"10 ", "2000 ", "1900\t", "2010  ", "1200 ", "900 9000 "})
    void handlesLongNumberListsLinearlyWithoutStackOverflow(String number) {
        for (String end : List.of("", "5", "4567", "x")) {
            String list = number.repeat(3_000) + end;
            long startNanos = System.nanoTime();
            PersonalDataRedactor.redact(list);
            assertThat((System.nanoTime() - startNanos) / 1_000_000L).isLessThan(1_000L);
        }
        assertThat(PersonalDataRedactor.redact(number.repeat(3_000) + "x")).isEqualTo(number.repeat(3_000) + "x");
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
