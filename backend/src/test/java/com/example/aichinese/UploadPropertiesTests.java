package com.example.aichinese;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.util.unit.DataSize;

import com.example.aichinese.config.UploadProperties;

class UploadPropertiesTests {

    private static final String UPLOAD_DIRECTORY = "./target/uploads";
    private static final String VIDEO_DIRECTORY = "./target/videos";
    private static final String BLANK_DIRECTORY = " ";
    private static final String DIRECTORY_MESSAGE = "directory";
    private static final String FILE_SIZE_MESSAGE = "file size";
    private static final long KILOBYTE = 1024L;
    private static final long MEGABYTE = KILOBYTE * KILOBYTE;

    @Test
    void trimsConfiguredDirectoriesAndAcceptsPositiveSizes() {
        UploadProperties properties = new UploadProperties();

        properties.setDirectory("  " + UPLOAD_DIRECTORY + "  ");
        properties.setRecordedVideoDirectory("  " + VIDEO_DIRECTORY + "  ");
        properties.setSupportScreenshotMaxFileSize(DataSize.ofKilobytes(2));
        properties.setAiAudioMaxFileSize(DataSize.ofKilobytes(3));
        properties.setAiImageMaxFileSize(DataSize.ofKilobytes(4));
        properties.setMaxVideoFileSize(DataSize.ofMegabytes(1));

        assertThat(properties.getDirectory()).isEqualTo(UPLOAD_DIRECTORY);
        assertThat(properties.getRecordedVideoDirectory()).isEqualTo(VIDEO_DIRECTORY);
        assertThat(properties.getSupportScreenshotMaxFileSize().toBytes()).isEqualTo(KILOBYTE * 2);
        assertThat(properties.getAiAudioMaxFileSize().toBytes()).isEqualTo(KILOBYTE * 3);
        assertThat(properties.getAiImageMaxFileSize().toBytes()).isEqualTo(KILOBYTE * 4);
        assertThat(properties.getMaxVideoFileSize().toBytes()).isEqualTo(MEGABYTE);

        DataSize tenGigabytes = DataSize.ofGigabytes(10);
        properties.setMaxVideoFileSize(tenGigabytes);
        assertThat(properties.getMaxVideoFileSize()).isEqualTo(tenGigabytes);
    }

    @Test
    void inMemoryPracticeUploadsMustFitByteArraysAndEncodedImageUrls() {
        UploadProperties properties = new UploadProperties();
        properties.setAiAudioMaxFileSize(DataSize.ofMegabytes(2047));
        properties.setAiImageMaxFileSize(DataSize.ofMegabytes(1535));
        assertRejects(() -> properties.setAiAudioMaxFileSize(DataSize.ofGigabytes(2)), FILE_SIZE_MESSAGE);
        assertRejects(() -> properties.setAiImageMaxFileSize(DataSize.ofMegabytes(1536)), FILE_SIZE_MESSAGE);
        properties.setSupportScreenshotMaxFileSize(DataSize.ofGigabytes(10));
    }

    @Test
    void rejectsBlankDirectories() {
        UploadProperties properties = new UploadProperties();

        assertRejects(() -> properties.setDirectory(null), DIRECTORY_MESSAGE);
        assertRejects(() -> properties.setDirectory(BLANK_DIRECTORY), DIRECTORY_MESSAGE);
        assertRejects(() -> properties.setRecordedVideoDirectory(null), DIRECTORY_MESSAGE);
        assertRejects(() -> properties.setRecordedVideoDirectory(BLANK_DIRECTORY), DIRECTORY_MESSAGE);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(longs = {-1, 0, 10L * 1024 * MEGABYTE + 1})
    void rejectsMissingOrOutOfRangeUploadSizes(Long bytes) {
        UploadProperties properties = new UploadProperties();
        DataSize size = bytes == null ? null : DataSize.ofBytes(bytes);

        assertRejects(() -> properties.setSupportScreenshotMaxFileSize(size), FILE_SIZE_MESSAGE);
        assertRejects(() -> properties.setAiAudioMaxFileSize(size), FILE_SIZE_MESSAGE);
        assertRejects(() -> properties.setAiImageMaxFileSize(size), FILE_SIZE_MESSAGE);
        assertRejects(() -> properties.setMaxVideoFileSize(size), FILE_SIZE_MESSAGE);
    }

    private static void assertRejects(ThrowingCallable action, String message) {
        assertThatThrownBy(action)
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining(message);
    }
}
