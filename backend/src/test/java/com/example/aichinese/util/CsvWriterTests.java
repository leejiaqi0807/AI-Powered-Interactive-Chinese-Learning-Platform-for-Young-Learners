package com.example.aichinese.util;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;

import org.junit.jupiter.api.Test;

class CsvWriterTests {

    @Test
    void quotesAndNeutralizesLeadingSpacesAndNewlinesBeforeFormulas() {
        String csv = new CsvWriter()
                .row(Arrays.asList("plain", null, OffsetDateTime.of(2026, 5, 1, 9, 5, 3, 0, ZoneOffset.ofHours(8))))
                .row(List.of("=1+1", " =HYPERLINK(\"http://x\")", "\u00A0+SUM(A1)", "\n=CMD", "a, \"b\""))
                .toString();

        assertThat(csv).isEqualTo(
                "plain,,2026-05-01 09:05:03+08:00\r\n"
                        + "'=1+1,\"' =HYPERLINK(\"\"http://x\"\")\",'\u00A0+SUM(A1),\"'\n=CMD\",\"a, \"\"b\"\"\"\r\n");
    }

    @Test
    void checksTabsAndLineBreaksAfterFormSpacesWithoutChangingOrdinaryIndentation() {
        String csv = new CsvWriter()
                .row(List.of(" \tvalue", "\u3000\rvalue", "\uFEFF\nvalue", "  text", "  ", ""))
                .toString();
        assertThat(csv).isEqualTo("' \tvalue,\"'\u3000\rvalue\",\"'\uFEFF\nvalue\",  text,  ,\r\n");
    }

    @Test
    void protectsFullWidthOperatorsAndInvisiblePrefixesButPreservesNumbers() {
        String csv = new CsvWriter()
                .row(List.of("＝1", "＋2", "－3", "＠name", "\u200B =4", "\u0085+5", " 你好", -6))
                .toString();
        assertThat(csv).isEqualTo("'＝1,'＋2,'－3,'＠name,'\u200B =4,'\u0085+5, 你好,-6\r\n");
    }
}
