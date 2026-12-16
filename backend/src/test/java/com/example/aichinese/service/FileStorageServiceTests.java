package com.example.aichinese.service;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpErrorContaining;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.function.Supplier;
import java.util.stream.Stream;

import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.entity.UploadedFile;
import com.example.aichinese.entity.User;
import com.example.aichinese.repository.UploadedFileRepository;
import com.example.aichinese.support.TestTransactions;
import com.example.aichinese.support.TestUploadFixtures;

import jakarta.persistence.EntityManager;

/**
 * An upload whose metadata row cannot be saved deletes the file it already stored; a practice-check upload is never
 * written to disk at all.
 */
class FileStorageServiceTests {

    private static final String METADATA_FAILURE_MESSAGE = "metadata failed";

    private final UploadedFileRepository uploadedFileRepository = mock(UploadedFileRepository.class);

    @TempDir
    Path uploadRoot;

    private final TransactionTemplate transaction = TestTransactions.synchronizingTemplate();

    @Test
    void supportScreenshotUploadDeletesStoredObjectWhenMetadataSaveFails() throws IOException {
        FileStorageService storage = storageService();
        assertStoredObjectDeletedWhenMetadataSaveFails(() -> {
            var screenshot = multipart("screen.png", "image/png", TestUploadFixtures.minimalPng());
            try (var staged = storage.stageSupportScreenshot(screenshot, false)) {
                storage.saveStagedUpload(staged, new User());
            }
        });
    }

    @Test
    void screenshotFingerprintMatchesTheBytesWrittenDuringStaging() throws IOException {
        byte[] image = TestUploadFixtures.minimalPng();
        try (var staged = storageService().stageSupportScreenshot(multipart("keep.png", "image/png", image), true)) {
            assertThat(staged.fingerprint()).containsExactly("keep.png", SecureTokens.sha256Hex(image));
        }
        assertNoStoredFiles();
    }

    @Test
    void discardedStagedSupportScreenshotLeavesNoStoredFile() throws IOException {
        FileStorageService storage = storageService();
        var staged = storage
                .stageSupportScreenshot(multipart("screen.png", "image/png", TestUploadFixtures.minimalPng()), false);
        staged.close();
        assertNoStoredFiles();
    }

    @Test
    void recordedVideoUploadDeletesStoredObjectWhenMetadataSaveFails() throws IOException {
        FileStorageService storage = storageService();
        assertStoredObjectDeletedWhenMetadataSaveFails(() -> {
            var video = multipart("lesson.mp4", "video/mp4", TestUploadFixtures.minimalMp4());
            try (var staged = storage.stageRecordedVideo(video)) {
                storage.saveStagedUpload(staged, new User());
            }
        });
    }

    @Test
    void discardedStagedVideoLeavesNoStoredFile() throws IOException {
        FileStorageService storage = storageService();
        var staged = storage
                .stageRecordedVideo(multipart("lesson.mp4", "video/mp4", TestUploadFixtures.minimalMp4()));
        staged.close();
        assertNoStoredFiles();
    }

    @Test
    void aVideoFileTypeBoxMaySpanThePrefixButCannotExtendPastTheFile() throws IOException {
        FileStorageService storage = storageService();
        byte[] header = TestUploadFixtures.minimalMp4();
        header[3] = 80;
        assertHttpErrorContaining(() -> storage.stageRecordedVideo(multipart("partial.mp4", "video/mp4", header)),
                400, "Uploaded video content does not match");
        assertNoStoredFiles();

        byte[] complete = Arrays.copyOf(header, 80);
        storage.stageRecordedVideo(multipart("whole.mp4", "video/mp4", complete)).close();
        assertNoStoredFiles();
    }

    @Test
    void aWebmLessonAcceptsVideoMimeParametersAndRejectsAnAudioContentType() throws IOException {
        FileStorageService storage = storageService();
        byte[] webm = TestUploadFixtures.minimalWebm();
        assertHttpErrorContaining(() -> storage.stageRecordedVideo(multipart("lesson.webm", "audio/webm", webm)),
                400, "Unsupported video content type");
        assertNoStoredFiles();

        when(uploadedFileRepository.save(any(UploadedFile.class))).thenAnswer(call -> call.getArgument(0));
        UploadedFile video;
        try (var staged = storage.stageRecordedVideo(multipart("lesson.webm", "video/webm;codecs=vp9", webm))) {
            video = storage.saveStagedUpload(staged, new User());
        }
        assertThat(video.getContentType()).isEqualTo("video/webm");
        assertThat(uploadRoot.resolve("videos").resolve(video.getStoredFileName())).hasBinaryContent(webm);
    }

    @Test
    void practiceCheckUploadsAreOnlyReadIntoMemory() throws IOException {
        FileStorageService.PracticeUpload upload = storageService()
                .readPracticeAudio(multipart("voice.webm", "audio/webm;codecs=opus", TestUploadFixtures.minimalWebm()));

        assertThat(upload.data()).isEqualTo(TestUploadFixtures.minimalWebm());
        assertThat(upload.contentType()).isEqualTo("audio/webm");
        assertNoStoredFiles();
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void unreadableUploadHeadersAreClientErrorsAndLeaveNoFile(boolean failsToOpen) throws IOException {
        var image = new MockMultipartFile("file", "photo.png", "image/png", TestUploadFixtures.minimalPng()) {
            @Override
            public InputStream getInputStream() throws IOException {
                if (failsToOpen) {
                    throw new IOException("Cannot open upload");
                }
                InputStream closed = InputStream.nullInputStream();
                closed.close();
                return closed;
            }
        };
        assertHttpErrorContaining(() -> storageService().stageSupportScreenshot(image, false), 400, "could not be read");
        assertNoStoredFiles();
    }

    @ParameterizedTest
    @ValueSource(ints = {-1, 1})
    void practiceChecksRejectIncompleteOrExtraBytesBeforeScoring(int sizeDifference) throws IOException {
        var photo = new MockMultipartFile("file", "character.png", "image/png", TestUploadFixtures.minimalPng()) {
            @Override
            public long getSize() {
                return super.getSize() + sizeDifference;
            }
        };
        assertHttpErrorContaining(() -> storageService().readPracticeImage(photo), 400, "could not be read");
        assertNoStoredFiles();
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void theSignatureAndPayloadComeFromTheSameStream(boolean practice) throws IOException {
        byte[] image = Arrays.copyOf(TestUploadFixtures.minimalPng(), 32_901);
        image[image.length - 1] = 7;
        var photo = new MockMultipartFile("file", "character.png", "image/png", image) {
            private boolean opened;

            @Override
            public InputStream getInputStream() throws IOException {
                assertThat(opened).isFalse();
                opened = true;
                return super.getInputStream();
            }

            @Override
            public byte[] getBytes() {
                throw new AssertionError("The checked stream must supply the actual upload");
            }
        };
        if (practice) {
            assertThat(storageService().readPracticeImage(photo).data()).isEqualTo(image);
        } else {
            try (var staged = storageService().stageSupportScreenshot(photo, true)) {
                assertThat(staged.fingerprint()).containsExactly("character.png", SecureTokens.sha256Hex(image));
            }
        }
        assertNoStoredFiles();
    }

    @ParameterizedTest(name = "post-save rollback and commit, video={0}")
    @ValueSource(booleans = {false, true})
    void storedFileFollowsTheTransactionOutcome(boolean video) throws IOException {
        FileStorageService storage = storageService();
        when(uploadedFileRepository.save(any(UploadedFile.class))).thenAnswer(call -> call.getArgument(0));

        byte[] content = video ? TestUploadFixtures.minimalMp4() : TestUploadFixtures.minimalPng();
        Supplier<UploadedFile> save = () -> {
            try (var staged = video
                    ? storage.stageRecordedVideo(multipart("lesson.mp4", "video/mp4", content))
                    : storage.stageSupportScreenshot(multipart("screen.png", "image/png", content), false)) {
                return storage.saveStagedUpload(staged, new User());
            }
        };

        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> {
            save.get();
            throw new IllegalStateException("later write failed");
        })).isInstanceOf(IllegalStateException.class).hasMessage("later write failed");
        assertNoStoredFiles();

        UploadedFile committed = transaction.execute(status -> save.get());
        var download = video ? storage.loadRecordedVideo(committed) : storage.loadSupportScreenshot(committed);
        assertThat(download.resource().getContentAsByteArray()).isEqualTo(content);
    }

    /** Saving the metadata fails after the file was written (reaching save proves it), so nothing is left on disk. */
    private void assertStoredObjectDeletedWhenMetadataSaveFails(ThrowingCallable upload) throws IOException {
        doThrow(new IllegalStateException(METADATA_FAILURE_MESSAGE)).when(uploadedFileRepository).save(any(UploadedFile.class));

        assertThatThrownBy(upload)
                .isInstanceOf(IllegalStateException.class)
                .hasMessage(METADATA_FAILURE_MESSAGE);

        assertNoStoredFiles();
    }

    private void assertNoStoredFiles() throws IOException {
        try (Stream<Path> files = Files.walk(uploadRoot)) {
            assertThat(files.filter(Files::isRegularFile)).isEmpty();
        }
    }

    private FileStorageService storageService() {
        UploadProperties properties = new UploadProperties();
        properties.setDirectory(uploadRoot.resolve("uploads").toString());
        properties.setRecordedVideoDirectory(uploadRoot.resolve("videos").toString());
        return new FileStorageService(uploadedFileRepository, properties, mock(EntityManager.class));
    }

    private static MockMultipartFile multipart(String filename, String contentType, byte[] content) {
        return new MockMultipartFile("file", filename, contentType, content);
    }
}
