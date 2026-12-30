package com.example.aichinese.service;

import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Collection;
import java.util.HexFormat;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Gatherers;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.unit.DataSize;
import org.springframework.web.multipart.MultipartFile;

import com.example.aichinese.config.UploadProperties;
import com.example.aichinese.entity.UploadedFile;
import com.example.aichinese.entity.User;
import com.example.aichinese.repository.UploadedFileRepository;
import com.example.aichinese.service.UploadStorageSupport.FileSignature;
import com.example.aichinese.service.UploadStorageSupport.UploadMetadata;
import com.example.aichinese.service.UploadStorageSupport.UploadPolicy;
import com.example.aichinese.util.AfterCommit;

import jakarta.persistence.EntityManager;
import lombok.AccessLevel;
import lombok.RequiredArgsConstructor;

/**
 * Stores and streams the uploads that are kept (recorded lesson videos, support screenshots) and removes the screenshots
 * of a deleted account; checks the pronunciation recordings and handwriting photos of practice checks, which are only
 * read into memory to be scored and never stored.
 */
@Service
@RequiredArgsConstructor
public class FileStorageService {

    private static final UploadPolicy RECORDED_VIDEO_POLICY = new UploadPolicy(
            Set.of(
                    FileSignature.MP4,
                    FileSignature.WEBM_VIDEO,
                    FileSignature.QUICKTIME),
            "Recorded video file is required.",
            "Uploaded video must include a valid extension. Allowed types are MP4, WEBM, and MOV.",
            "Unsupported video type. Allowed types are MP4, WEBM, and MOV.",
            "Unsupported video content type. Allowed types are video/mp4, video/webm, and video/quicktime.",
            "Uploaded video content does not match the declared MP4/WEBM/MOV type.");

    private static final UploadPolicy PRACTICE_AUDIO_POLICY = mediaUploadPolicy(
            Set.of(
                    FileSignature.WEBM_AUDIO,
                    FileSignature.WEBM_VIDEO,
                    FileSignature.WAV,
                    FileSignature.MP3),
            "Unsupported audio file type. Allowed types are WEBM, WAV, MPEG, and MP3.",
            "Uploaded audio content does not match the declared WEBM/WAV/MP3 type.");

    /** Handwriting photos of practice checks and support screenshots. */
    static final UploadPolicy IMAGE_POLICY = mediaUploadPolicy(
            Set.of(
                    FileSignature.PNG,
                    FileSignature.JPEG),
            "Unsupported image file type. Allowed types are PNG, JPG, and JPEG.",
            "Uploaded image content does not match the declared PNG/JPG/JPEG type.");

    /** Upload rows removed per bulk delete. */
    private static final int DELETE_BATCH_SIZE = 500;

    private final UploadedFileRepository uploadedFileRepository;
    private final PendingSupportErasure supportErasure;
    private final UploadProperties uploadProperties;
    private final EntityManager entityManager;

    /** Validates and streams a recorded lesson video to disk outside any database lock. */
    public StagedUpload stageRecordedVideo(MultipartFile multipartFile) {
        return stage(multipartFile, uploadProperties.getMaxVideoFileSize(), RECORDED_VIDEO_POLICY,
                uploadProperties.getRecordedVideoDirectory(),
                "Recorded video could not be stored.", null);
    }

    public StoredFileDownload loadRecordedVideo(UploadedFile uploadedFile) {
        return UploadStorageSupport.loadManagedFile(
                uploadProperties.getRecordedVideoDirectory(), uploadedFile, "Requested video could not be found.");
    }

    /** Removes the bytes after commit only when the last reference to this upload went with the draft. */
    @Transactional
    public void deleteUnusedRecordedVideo(UploadedFile file) {
        // Snapshot the stored filename while the row is still present and managed, so lazy proxies stay safe after delete+detach.
        UploadStorageSupport.ManagedFileRef ref = UploadStorageSupport.ManagedFileRef.of(file);
        if (uploadedFileRepository.deleteIfUnreferenced(ref.id()) == 1) {
            entityManager.detach(file);
            UploadStorageSupport.deleteManagedFileRefs(uploadProperties.getRecordedVideoDirectory(), List.of(ref));
        }
    }

    /** Validates and streams a support screenshot to disk outside any database lock. */
    public StagedUpload stageSupportScreenshot(MultipartFile multipartFile) {
        return stage(multipartFile, uploadProperties.getSupportScreenshotMaxFileSize(), IMAGE_POLICY,
                supportDirectory(), "Uploaded file could not be stored.", SecureTokens.sha256());
    }

    private static StagedUpload stage(MultipartFile file, DataSize maxSize, UploadPolicy policy,
            String directory, String failureMessage, MessageDigest digest) {
        UploadMetadata metadata = UploadStorageSupport.validateMetadata(file, maxSize, policy);
        String storedName = UUID.randomUUID() + metadata.extension();
        Path path = UploadStorageSupport.storeMultipartFile(file, metadata,
                UploadStorageSupport.resolveBaseDirectory(directory), storedName, failureMessage, digest);
        List<String> fingerprint = digest == null ? List.of()
                : List.of(metadata.originalFileName(), HexFormat.of().formatHex(digest.digest()));
        return new StagedUpload(path, metadata, fingerprint);
    }

    /** Once metadata is saved, the database transaction owns the file and removes it on rollback. */
    @Transactional(propagation = Propagation.MANDATORY)
    public UploadedFile saveStagedUpload(StagedUpload staged, User owner) {
        AfterCommit.onRollback(() -> UploadStorageSupport.deleteQuietly(staged.path));
        UploadedFile metadata = new UploadedFile();
        metadata.setOwnerUser(owner);
        // Staff need the screenshot, not a filename which can contain a name, school or device ID.
        metadata.setFileName(staged.metadata.policy() == IMAGE_POLICY
                ? "screenshot" + staged.metadata.extension() : staged.metadata.originalFileName());
        metadata.setStoredFileName(staged.path.getFileName().toString());
        metadata.setContentType(staged.metadata.contentType());
        metadata.setFileSize(staged.metadata.size());
        UploadedFile saved = uploadedFileRepository.save(metadata);
        staged.saved = true;
        return saved;
    }

    /** Close with try-with-resources to remove an upload that never reached its metadata transaction. */
    @RequiredArgsConstructor(access = AccessLevel.PRIVATE)
    public static final class StagedUpload implements AutoCloseable {
        private final Path path;
        private final UploadMetadata metadata;
        private final List<String> fingerprint;
        private boolean saved;

        /** Identifies the actual attachment of a retry before the account or ticket row is locked. */
        public List<String> fingerprint() {
            return fingerprint;
        }

        @Override
        public void close() {
            if (!saved) {
                UploadStorageSupport.deleteQuietly(path);
            }
        }
    }

    public StoredFileDownload loadSupportScreenshot(UploadedFile uploadedFile) {
        return UploadStorageSupport.loadManagedFile(supportDirectory(), uploadedFile, "Requested file could not be found.");
    }

    /** Removes a batch of support screenshots in bounded DB deletes, detaches them, and schedules disk cleanup after commit. */
    @Transactional
    public void deleteSupportScreenshots(Collection<UploadedFile> files) {
        List<UploadStorageSupport.ManagedFileRef> refs = files.stream()
                .map(UploadStorageSupport.ManagedFileRef::of)
                .toList();
        supportErasure.remember(refs);
        List<Long> ids = refs.stream().map(UploadStorageSupport.ManagedFileRef::id).toList();
        ids.stream().gather(Gatherers.windowFixed(DELETE_BATCH_SIZE)).forEach(uploadedFileRepository::deleteAllByIdInBatch);
        files.forEach(entityManager::detach);
        UploadStorageSupport.deleteManagedFileRefs(supportDirectory(), refs);
    }

    /** A pronunciation recording (WEBM, WAV or MP3 within the AI audio size limit), read into memory. */
    public PracticeUpload readPracticeAudio(MultipartFile multipartFile) {
        return readPracticeUpload(multipartFile, uploadProperties.getAiAudioMaxFileSize(), PRACTICE_AUDIO_POLICY);
    }

    /** A handwriting photo (PNG or JPEG within the AI image size limit), read into memory. */
    public PracticeUpload readPracticeImage(MultipartFile multipartFile) {
        return readPracticeUpload(multipartFile, uploadProperties.getAiImageMaxFileSize(), IMAGE_POLICY);
    }

    /** Only the bytes and media type are needed to score a practice upload. */
    public record PracticeUpload(byte[] data, String contentType) {
    }

    private static PracticeUpload readPracticeUpload(
            MultipartFile multipartFile, DataSize maxFileSize, UploadPolicy policy) {
        UploadMetadata metadata = UploadStorageSupport.validateMetadata(multipartFile, maxFileSize, policy);
        try (InputStream input = multipartFile.getInputStream()) {
            byte[] prefix = metadata.readPrefix(input);
            byte[] data = Arrays.copyOf(prefix, Math.toIntExact(metadata.size()));
            int remaining = data.length - prefix.length;
            if (input.readNBytes(data, prefix.length, remaining) != remaining || input.read() != -1) {
                throw new IOException("Upload size mismatch");
            }
            return new PracticeUpload(data, metadata.contentType());
        } catch (IOException exception) {
            throw UploadStorageSupport.unreadable(exception);
        }
    }

    private String supportDirectory() {
        return Path.of(uploadProperties.getDirectory(), "support").toString();
    }

    /** Audio and image uploads share their messages; an unsupported extension or content type reads the same. */
    private static UploadPolicy mediaUploadPolicy(
            Set<FileSignature> allowedSignatures,
            String invalidTypeMessage,
            String invalidSignatureMessage) {
        return new UploadPolicy(
                allowedSignatures,
                "Uploaded file is required.",
                "Uploaded file must include a valid extension.",
                invalidTypeMessage,
                invalidTypeMessage,
                invalidSignatureMessage);
    }
}
