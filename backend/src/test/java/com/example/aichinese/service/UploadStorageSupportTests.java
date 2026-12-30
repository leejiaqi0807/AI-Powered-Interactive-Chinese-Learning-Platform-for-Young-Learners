package com.example.aichinese.service;

import static com.example.aichinese.support.HttpErrorAssertions.assertHttpError;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.transaction.support.TransactionTemplate;

import com.example.aichinese.entity.UploadedFile;
import com.example.aichinese.service.UploadStorageSupport.FileSignature;
import com.example.aichinese.service.UploadStorageSupport.ManagedFileRef;
import com.example.aichinese.service.UploadStorageSupport.UploadMetadata;
import com.example.aichinese.support.TestTransactions;
import com.example.aichinese.support.TestUploadFixtures;

@ExtendWith(OutputCaptureExtension.class)
class UploadStorageSupportTests {

    private static final String CONTENT = "demo";
    private static final String STORED_FILE_NAME = "stored.pdf";
    private static final String ESCAPING_FILE_NAME = "../outside.pdf";
    private static final String BLANK_STORED_FILE_NAME = " ";
    private static final String STORAGE_FAILED_MESSAGE = "Storage failed.";
    private static final String FILE_NOT_FOUND_MESSAGE = "File not found.";
    private static final String SENSITIVE_DIRECTORY = "sensitive-server-root";
    private static final String NESTED_FILE_NAME = "nested.txt";
    private static final String NESTED_FILE_CONTENT = "keeps the directory non-empty";
    private static final String SAFE_DELETION_LOG = "Failed to delete stored upload. Reconcile storage with the file index.";

    @TempDir
    Path tempDir;

    private final TransactionTemplate transaction = TestTransactions.synchronizingTemplate();

    private Path store(MockMultipartFile file, String name) {
        var metadata = new UploadMetadata("photo.png", ".png", "image/png", file.getSize(),
                FileSignature.PNG, FileStorageService.IMAGE_POLICY);
        return UploadStorageSupport.storeMultipartFile(file, metadata, tempDir, name, STORAGE_FAILED_MESSAGE, null);
    }

    @Test
    void interruptedCopyRemovesItsPartialFile() {
        MockMultipartFile upload = new MockMultipartFile("file", new byte[128]) {
            @Override
            public InputStream getInputStream() {
                return new InputStream() {
                    private final byte[] partial = Arrays.copyOf(TestUploadFixtures.minimalPng(), 80);
                    private int offset;

                    @Override
                    public int read() throws IOException {
                        if (offset < partial.length) {
                            return partial[offset++] & 0xff;
                        }
                        throw new IOException("Upload interrupted");
                    }
                };
            }
        };
        assertHttpError(() -> store(upload, STORED_FILE_NAME), 500, STORAGE_FAILED_MESSAGE);
        assertThat(tempDir.resolve(STORED_FILE_NAME)).doesNotExist();
    }

    @Test
    void aLongerStreamStopsAtTheFirstExtraByteAndRemovesThePartialFile() {
        byte[] content = Arrays.copyOf(TestUploadFixtures.minimalPng(), 32_768);
        var stream = new ByteArrayInputStream(content);
        MockMultipartFile upload = new MockMultipartFile("file", content) {
            @Override
            public long getSize() {
                return 100;
            }

            @Override
            public InputStream getInputStream() {
                return stream;
            }
        };

        assertHttpError(() -> store(upload, STORED_FILE_NAME), 500, STORAGE_FAILED_MESSAGE);
        assertThat(stream.available()).isEqualTo(content.length - 101);
        assertThat(tempDir.resolve(STORED_FILE_NAME)).doesNotExist();
    }

    @Test
    void aPrematureEndOfStreamAlsoRemovesThePartialFile() {
        MockMultipartFile upload = new MockMultipartFile("file", TestUploadFixtures.minimalPng()) {
            @Override
            public long getSize() {
                return super.getSize() + 1;
            }
        };
        assertHttpError(() -> store(upload, STORED_FILE_NAME), 500, STORAGE_FAILED_MESSAGE);
        assertThat(tempDir.resolve(STORED_FILE_NAME)).doesNotExist();
    }

    @Test
    void failedCopyDoesNotOverwriteOrDeleteAnExistingTarget() throws IOException {
        Path existing = Files.writeString(tempDir.resolve(STORED_FILE_NAME), CONTENT);
        assertHttpError(() -> store(new MockMultipartFile("file", TestUploadFixtures.minimalPng()), STORED_FILE_NAME),
                500, STORAGE_FAILED_MESSAGE);
        assertThat(existing).hasContent(CONTENT);
    }

    @Test
    void rollingBackDeletionKeepsTheStoredFile() throws IOException {
        Path existing = Files.writeString(tempDir.resolve(STORED_FILE_NAME), CONTENT);
        assertThatThrownBy(() -> transaction.executeWithoutResult(status -> {
            deleteSingleManagedFile(STORED_FILE_NAME);
            throw new IllegalStateException("Later database operation failed");
        })).isInstanceOf(IllegalStateException.class).hasMessage("Later database operation failed");
        assertThat(existing).hasContent(CONTENT);
    }

    @Test
    void deletionWaitsForTheTransactionToCommit() throws IOException {
        Path existing = Files.writeString(tempDir.resolve(STORED_FILE_NAME), CONTENT);
        transaction.executeWithoutResult(status -> {
            deleteSingleManagedFile(STORED_FILE_NAME);
            assertThat(existing).hasContent(CONTENT);
        });
        assertThat(existing).doesNotExist();
    }

    @Test
    void deletionWithoutATransactionStillRemovesTheFile() throws IOException {
        Path existing = Files.writeString(tempDir.resolve(STORED_FILE_NAME), CONTENT);
        deleteSingleManagedFile(STORED_FILE_NAME);
        assertThat(existing).doesNotExist();
    }

    private void deleteSingleManagedFile(String storedFileName) {
        UploadStorageSupport.deleteManagedFileRefs(tempDir.toString(), List.of(new ManagedFileRef(1L, storedFileName)));
    }

    @Test
    void batchDeletionSkipsBadRowsAndDirectoriesWithoutLosingTheValidDeletion() throws IOException {
        Path retained = Files.writeString(tempDir.resolve(STORED_FILE_NAME), CONTENT);
        Path directory = Files.createDirectory(tempDir.resolve("subdirectory"));
        Path removed = Files.writeString(tempDir.resolve("removed.png"), CONTENT);

        transaction.executeWithoutResult(status -> UploadStorageSupport.deleteManagedFileRefs(tempDir.toString(), List.of(
                new ManagedFileRef(1L, " " + STORED_FILE_NAME),
                new ManagedFileRef(2L, directory.getFileName().toString()),
                new ManagedFileRef(3L, BLANK_STORED_FILE_NAME),
                new ManagedFileRef(4L, ESCAPING_FILE_NAME),
                new ManagedFileRef(5L, removed.getFileName().toString()))));

        assertThat(removed).doesNotExist();
        assertThat(retained).hasContent(CONTENT);
        assertThat(directory).isDirectory();
    }

    @Test
    void storeMultipartFileClosesTheUploadStreamAfterCopying() {
        CloseTrackingMultipartFile multipartFile = new CloseTrackingMultipartFile();

        Path storedPath = store(multipartFile, STORED_FILE_NAME);

        assertThat(storedPath).hasBinaryContent(TestUploadFixtures.minimalPng());
        assertThat(multipartFile.openedStreams).hasSize(1);
        assertThat(multipartFile.openedStreams.getFirst().closed).isTrue();
    }

    @Test
    void storeMultipartFileRejectsManagedPathEscape() {
        CloseTrackingMultipartFile multipartFile = new CloseTrackingMultipartFile();

        assertHttpError(() -> store(multipartFile, ESCAPING_FILE_NAME),
                400, UploadStorageSupport.INVALID_UPLOAD_TARGET_MESSAGE);

        assertThat(multipartFile.openedStreams).isEmpty();
    }

    @Test
    void deleteQuietlyDoesNotExposeAbsolutePathWhenCleanupFails(CapturedOutput output) throws Exception {
        Path managedDirectory = tempDir.resolve(SENSITIVE_DIRECTORY).resolve(STORED_FILE_NAME);
        Files.createDirectories(managedDirectory);
        Files.writeString(managedDirectory.resolve(NESTED_FILE_NAME), NESTED_FILE_CONTENT);

        UploadStorageSupport.deleteQuietly(managedDirectory);

        assertThat(output)
                .contains(SAFE_DELETION_LOG).doesNotContain(STORED_FILE_NAME)
                .contains("Exception")
                .doesNotContain(tempDir.toString())
                .doesNotContain(SENSITIVE_DIRECTORY)
                .doesNotContain(NESTED_FILE_NAME)
                .doesNotContain("at com.example.aichinese");
    }

    @Test
    void loadManagedFileReturnsNotFoundForBlankOrEscapingMetadata() {
        assertNotFoundWhenLoading(uploadedFile(BLANK_STORED_FILE_NAME));
        assertNotFoundWhenLoading(uploadedFile(ESCAPING_FILE_NAME));
    }

    @Test
    void downloadsNeverRedirectMalformedNamesToAnExistingUpload() throws IOException {
        Files.writeString(tempDir.resolve(STORED_FILE_NAME), CONTENT);
        UploadedFile alias = uploadedFile(" " + STORED_FILE_NAME);
        alias.setFileSize((long) CONTENT.length());
        assertNotFoundWhenLoading(alias);
        alias.setStoredFileName(STORED_FILE_NAME + ".");
        assertNotFoundWhenLoading(alias);
    }

    @Test
    void missingUploadsAndDirectoriesStayMissingAfterReadAndCleanup() throws IOException {
        var file = uploadedFile(STORED_FILE_NAME);
        assertNotFoundWhenLoading(file);
        Files.createDirectory(tempDir.resolve(STORED_FILE_NAME));
        assertNotFoundWhenLoading(file);

        Path gone = tempDir.resolve("gone");
        assertHttpError(() -> UploadStorageSupport.loadManagedFile(gone.toString(), file, FILE_NOT_FOUND_MESSAGE),
                404, FILE_NOT_FOUND_MESSAGE);
        UploadStorageSupport.deleteManagedFileRefs(gone.toString(), List.of(ManagedFileRef.of(file)));
        assertThat(gone).doesNotExist();
    }

    @Test
    void extractSafeOriginalFileNameNormalizesPathSegmentsAcrossPlatforms() {
        assertThat(UploadStorageSupport.extractSafeOriginalFileName("C:\\fakepath\\certificate.pdf"))
                .isEqualTo("certificate.pdf");
        assertThat(UploadStorageSupport.extractSafeOriginalFileName("/tmp/uploads/lesson notes.pdf"))
                .isEqualTo("lesson notes.pdf");
    }

    @Test
    void extractSafeOriginalFileNameRemovesDangerousCharactersAndLeadingDots() {
        assertThat(UploadStorageSupport.extractSafeOriginalFileName("folder\\\u202eevil:report?.pdf"))
                .isEqualTo("_evil_report_.pdf");
        assertThat(UploadStorageSupport.extractSafeOriginalFileName("../.env"))
                .isEqualTo("env");
    }

    @Test
    void extractSafeOriginalFileNameRejectsBlankPathSegments() {
        assertHttpError(() -> UploadStorageSupport.extractSafeOriginalFileName("folder\\"),
                400, UploadStorageSupport.INVALID_FILE_NAME_MESSAGE);
    }

    @Test
    void extractSafeOriginalFileNameRejectsNamesLongerThanTheStoredColumn() {
        String longestStorableName = "a".repeat(251) + ".pdf";

        assertThat(UploadStorageSupport.extractSafeOriginalFileName(longestStorableName))
                .isEqualTo(longestStorableName);
        assertHttpError(() -> UploadStorageSupport.extractSafeOriginalFileName("a" + longestStorableName),
                400, UploadStorageSupport.INVALID_FILE_NAME_MESSAGE);
    }

    private static boolean matches(FileSignature format, byte[] file) {
        return format.matches(file, file.length);
    }

    @Test
    void mp4SignatureAcceptsCompatibleBrandsAndRejectsAudioOnlyM4aOrInvalidBoxSize() {
        // Major brand unknown ("xxxx"), compatible brand "iso6" -> valid ISO 14496-12 MP4 box.
        byte[] compatibleIso6 = new byte[] {
                0x00, 0x00, 0x00, 0x18,
                'f', 't', 'y', 'p',
                'x', 'x', 'x', 'x',
                0x00, 0x00, 0x00, 0x00,
                'i', 's', 'o', '6',
                'h', 'v', 'c', '1'
        };
        assertThat(matches(FileSignature.MP4, compatibleIso6)).isTrue();

        // Audio-only M4A brand without a video brand must not match MP4 video.
        byte[] m4aOnly = new byte[] {
                0x00, 0x00, 0x00, 0x14,
                'f', 't', 'y', 'p',
                'M', '4', 'A', ' ',
                0x00, 0x00, 0x00, 0x00,
                'M', '4', 'A', ' '
        };
        assertThat(matches(FileSignature.MP4, m4aOnly)).isFalse();

        // Malformed ftyp box size (not >= 16 and 4-byte aligned) is rejected.
        byte[] badBoxSize = new byte[] {
                0x00, 0x00, 0x00, 0x13,
                'f', 't', 'y', 'p',
                'i', 's', 'o', 'm',
                0x00, 0x00, 0x00, 0x00,
                'i', 's', 'o', 'm'
        };
        assertThat(matches(FileSignature.MP4, badBoxSize)).isFalse();
    }

    @Test
    void mp3SignatureRequiresValidFrameHeaderFieldsWhenNoId3Tag() {
        // MPEG1 Layer III, 128 kbps, 44.1 kHz -> valid MP3 frame sync.
        assertThat(matches(FileSignature.MP3, new byte[] { (byte) 0xFF, (byte) 0xFB, (byte) 0x90 }))
                .isTrue();
        // ID3 tag header -> valid.
        assertThat(matches(FileSignature.MP3, new byte[] { 'I', 'D', '3', 0x03 })).isTrue();
        // All-ones (invalid bitrate 0xF and reserved sample rate 0x3) -> rejected.
        assertThat(matches(FileSignature.MP3, new byte[] { (byte) 0xFF, (byte) 0xFF, (byte) 0xFF }))
                .isFalse();
        // Reserved MPEG version 01 (bits 4..3 = 01 -> 0xEA) -> rejected.
        assertThat(matches(FileSignature.MP3, new byte[] { (byte) 0xFF, (byte) 0xEA, (byte) 0x90 }))
                .isFalse();
        // Reserved layer 00 (bits 2..1 = 00 -> 0xF8) -> rejected.
        assertThat(matches(FileSignature.MP3, new byte[] { (byte) 0xFF, (byte) 0xF8, (byte) 0x90 }))
                .isFalse();
    }

    private void assertNotFoundWhenLoading(UploadedFile uploadedFile) {
        assertHttpError(() -> UploadStorageSupport.loadManagedFile(tempDir.toString(), uploadedFile, FILE_NOT_FOUND_MESSAGE),
                404, FILE_NOT_FOUND_MESSAGE);
    }

    private static UploadedFile uploadedFile(String storedFileName) {
        UploadedFile uploadedFile = new UploadedFile();
        uploadedFile.setStoredFileName(storedFileName);
        return uploadedFile;
    }

    private static final class CloseTrackingMultipartFile extends MockMultipartFile {

        private final List<CloseTrackingInputStream> openedStreams = new ArrayList<>();

        private CloseTrackingMultipartFile() {
            super("file", TestUploadFixtures.minimalPng());
        }

        @Override
        public InputStream getInputStream() throws IOException {
            CloseTrackingInputStream stream = new CloseTrackingInputStream(getBytes());
            openedStreams.add(stream);
            return stream;
        }
    }

    private static final class CloseTrackingInputStream extends ByteArrayInputStream {

        private boolean closed;

        private CloseTrackingInputStream(byte[] content) {
            super(content);
        }

        @Override
        public void close() throws IOException {
            closed = true;
            super.close();
        }
    }
}
