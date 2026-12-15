package com.example.aichinese.config;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.util.unit.DataSize;

import lombok.Getter;

@Getter
@ConfigurationProperties(prefix = "app.upload")
public class UploadProperties {

    private static final DataSize MAX_STREAMED_SIZE = DataSize.ofGigabytes(10);
    // Largest whole MiB below the JVM array limit. Image data also expands by 4/3 in a Base64 data URL.
    private static final DataSize MAX_AUDIO_SIZE = DataSize.ofMegabytes(2047);
    private static final DataSize MAX_IMAGE_SIZE = DataSize.ofMegabytes(1535);

    private String directory = "./uploads";
    /** The screenshot a learner may add to a support request (Report a problem). */
    private DataSize supportScreenshotMaxFileSize = DataSize.ofMegabytes(5);
    private DataSize aiAudioMaxFileSize = DataSize.ofMegabytes(10);
    private DataSize aiImageMaxFileSize = DataSize.ofMegabytes(10);
    private String recordedVideoDirectory = "./uploads/recorded-videos";
    private DataSize maxVideoFileSize = DataSize.ofMegabytes(200);

    public void setDirectory(String directory) {
        this.directory = requireText(directory, "Upload directory must not be blank.");
    }

    public void setSupportScreenshotMaxFileSize(DataSize supportScreenshotMaxFileSize) {
        this.supportScreenshotMaxFileSize = requireValidSize(
                supportScreenshotMaxFileSize, MAX_STREAMED_SIZE,
                "Maximum support screenshot file size");
    }

    public void setAiAudioMaxFileSize(DataSize aiAudioMaxFileSize) {
        this.aiAudioMaxFileSize = requireValidSize(
                aiAudioMaxFileSize, MAX_AUDIO_SIZE,
                "Maximum AI audio file size");
    }

    public void setAiImageMaxFileSize(DataSize aiImageMaxFileSize) {
        this.aiImageMaxFileSize = requireValidSize(
                aiImageMaxFileSize, MAX_IMAGE_SIZE,
                "Maximum AI image file size");
    }

    public void setRecordedVideoDirectory(String recordedVideoDirectory) {
        this.recordedVideoDirectory = requireText(
                recordedVideoDirectory,
                "Recorded video upload directory must not be blank.");
    }

    public void setMaxVideoFileSize(DataSize maxVideoFileSize) {
        this.maxVideoFileSize = requireValidSize(maxVideoFileSize, MAX_STREAMED_SIZE, "Maximum recorded video file size");
    }

    private static String requireText(String value, String message) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(message);
        }
        return value.strip();
    }

    private static DataSize requireValidSize(DataSize value, DataSize limit, String label) {
        if (value == null) {
            throw new IllegalArgumentException(label + " must not be null.");
        }
        long bytes = value.toBytes();
        if (bytes <= 0) {
            throw new IllegalArgumentException(label + " must be greater than zero.");
        }
        if (bytes > limit.toBytes()) {
            throw new IllegalArgumentException(label + " must be at most " + limit.toMegabytes() + " MB.");
        }
        return value;
    }
}
