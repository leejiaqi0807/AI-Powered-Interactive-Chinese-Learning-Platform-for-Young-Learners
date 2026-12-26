package com.example.aichinese.controller;

import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import com.example.aichinese.service.StoredFileDownload;

/**
 * Unit coverage for {@code FileDownloadResponseBuilder} - pins the MIME fallback
 * (an unusable stored content type becomes {@code application/octet-stream}), that
 * only videos are shown in the page, UTF-8 filename encoding, and the private-download
 * headers. {@code Cache-Control: no-store} comes once from ApiInterceptorConfig
 * (checked by the download integration tests), so the builder must not add a second copy.
 */
class FileDownloadResponseBuilderTests {

    private static final String CONTENT_DISPOSITION = "Content-Disposition";
    private static final String CONTENT_TYPE_OPTIONS = "X-Content-Type-Options";
    private static final String CROSS_ORIGIN_RESOURCE_POLICY = "Cross-Origin-Resource-Policy";
    private static final String NO_SNIFF = "nosniff";
    private static final String SAME_ORIGIN = "same-origin";

    /** No usable type, or one the browser could render or run. */
    @ParameterizedTest
    @ValueSource(strings = {"not a valid content type", "*/*", "image/*", "video/*", "text/html", "image/x-svg+xml",
            "image/svg", "video/vnd.mpeg.dash.mpd+xml", "application/ecmascript"})
    void unusableAndUnsafeContentTypesAreSentAsAnOctetStreamAttachment(String contentType) {
        StoredFileDownload download = download("lesson.mp4", contentType);

        ResponseEntity<Resource> response = FileDownloadResponseBuilder.buildInlineDownloadResponse(download);

        assertThat(response.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_OCTET_STREAM);
        assertThat(response.getHeaders().getFirst(CONTENT_DISPOSITION)).startsWith("attachment;").contains("lesson.mp4");
        assertPrivateDownloadHeaders(response);
        assertThat(response.getBody()).isSameAs(download.resource());
    }

    @Test
    void onlyVideosAreShownInThePage() {
        ResponseEntity<Resource> video = FileDownloadResponseBuilder.buildInlineDownloadResponse(
                download("lesson.mp4", "video/mp4"));
        assertThat(video.getHeaders().getContentType()).isEqualTo(MediaType.valueOf("video/mp4"));
        assertThat(video.getHeaders().getFirst(CONTENT_DISPOSITION)).startsWith("inline;");

        ResponseEntity<Resource> image = FileDownloadResponseBuilder.buildInlineDownloadResponse(
                download("screenshot.png", "image/png"));
        assertThat(image.getHeaders().getContentType()).isEqualTo(MediaType.IMAGE_PNG);
        assertThat(image.getHeaders().getFirst(CONTENT_DISPOSITION)).startsWith("attachment;");
    }

    @Test
    void blankStoredMetadataFallsBackToAFixedNameAndOctetStream() {
        ResponseEntity<Resource> response = FileDownloadResponseBuilder.buildInlineDownloadResponse(download(" ", " "));

        assertThat(response.getHeaders().getContentType()).isEqualTo(MediaType.APPLICATION_OCTET_STREAM);
        assertThat(response.getHeaders().getFirst(CONTENT_DISPOSITION)).contains("download");
    }

    @Test
    void attachmentDownloadUsesAttachmentDisposition() {
        StoredFileDownload download = download("support-attachment.pdf", "application/pdf");

        ResponseEntity<Resource> response = FileDownloadResponseBuilder.buildAttachmentDownloadResponse(download);

        assertThat(response.getHeaders().getFirst(CONTENT_DISPOSITION))
                .startsWith("attachment;")
                .contains("support-attachment.pdf");
        assertPrivateDownloadHeaders(response);
    }

    @Test
    void unsafeFileNameCharactersAreSanitizedBeforeEnteringHeaders() {
        StoredFileDownload download = download("..\\private/lesson\r\nX-Injected: yes.pdf", "application/pdf");

        ResponseEntity<Resource> response = FileDownloadResponseBuilder.buildAttachmentDownloadResponse(download);

        String contentDisposition = response.getHeaders().getFirst(CONTENT_DISPOSITION);
        assertThat(contentDisposition)
                .doesNotContain("\r", "\n", "\\", "/", "X-Injected: yes")
                .contains("filename*=UTF-8''_private_lesson_X-Injected_%20yes.pdf");
        assertThat(response.getHeaders().getFirst(CONTENT_TYPE_OPTIONS)).isEqualTo(NO_SNIFF);
    }

    @Test
    void nonAsciiFileNameUsesRfc5987Utf8PercentEncoding() {
        StoredFileDownload download = download("汉语第一课.pdf", "application/pdf");

        ResponseEntity<Resource> response = FileDownloadResponseBuilder.buildAttachmentDownloadResponse(download);

        assertPrivateDownloadHeaders(response);
        assertThat(response.getHeaders().getFirst(CONTENT_DISPOSITION))
                .startsWith("attachment;")
                .contains("filename*=UTF-8''%E6%B1%89%E8%AF%AD%E7%AC%AC%E4%B8%80%E8%AF%BE.pdf");
    }

    @Test
    void csvAttachmentAppliesPrivateDownloadHeadersAndSanitizesFileName() {
        ResponseEntity<byte[]> response = FileDownloadResponseBuilder.csvAttachment(
                "../audit\r\nexport.csv", "a,b\n1,2\n");

        assertPrivateDownloadHeaders(response);
        assertThat(response.getHeaders().getContentType())
                .isEqualTo(MediaType.parseMediaType("text/csv;charset=UTF-8"));
        assertThat(response.getHeaders().getFirst(CONTENT_DISPOSITION))
                .startsWith("attachment;")
                .doesNotContain("\r", "\n", "..");
        assertThat(new String(response.getBody(), StandardCharsets.UTF_8))
                .startsWith("\uFEFFa,b\n1,2\n");
    }

    private static StoredFileDownload download(String filename, String contentType) {
        return new StoredFileDownload(
                new ByteArrayResource("demo".getBytes(StandardCharsets.UTF_8)), filename, contentType);
    }

    private static void assertPrivateDownloadHeaders(ResponseEntity<?> response) {
        assertThat(response.getHeaders().getCacheControl()).isNull();
        assertThat(response.getHeaders().getPragma()).isNull();
        assertThat(response.getHeaders().getExpires()).isZero();
        assertThat(response.getHeaders().getFirst(CONTENT_TYPE_OPTIONS)).isEqualTo(NO_SNIFF);
        assertThat(response.getHeaders().getFirst(CROSS_ORIGIN_RESOURCE_POLICY)).isEqualTo(SAME_ORIGIN);
    }
}
