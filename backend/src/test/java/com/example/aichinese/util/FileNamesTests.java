package com.example.aichinese.util;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class FileNamesTests {

    @Test
    void stripsUnicodeSpacesAndHandlesNull() {
        assertThat(FileNames.sanitize(null)).isEmpty();
        assertThat(FileNames.sanitize("\u00A0\u202F")).isEmpty();
        assertThat(FileNames.sanitize("\u00A0..photo.png\u00A0")).isEqualTo("photo.png");
        assertThat(FileNames.sanitize("lesson\u00A0\u00A0notes.mp4")).isEqualTo("lesson notes.mp4");
    }
}
