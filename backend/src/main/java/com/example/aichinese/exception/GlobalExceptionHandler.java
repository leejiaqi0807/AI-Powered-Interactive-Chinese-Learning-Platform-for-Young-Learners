package com.example.aichinese.exception;

import static com.example.aichinese.dto.ApiResponse.failure;

import java.io.IOException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.MessageSourceResolvable;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.dao.ConcurrencyFailureException;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.validation.FieldError;
import org.springframework.web.ErrorResponse;
import org.springframework.web.HttpMediaTypeNotAcceptableException;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.multipart.support.MissingServletRequestPartException;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.resource.NoResourceFoundException;
import org.springframework.web.util.UrlPathHelper;

import com.example.aichinese.config.SecurityConfig;
import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.util.ExceptionLogUtils;
import com.example.aichinese.util.RequestIdHolder;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import jakarta.validation.Path;

@RestControllerAdvice
@Order(Ordered.HIGHEST_PRECEDENCE)
public class GlobalExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);

    private static final int MAX_FIELD_KEY_LENGTH = 80;
    private static final Pattern UNSAFE_FIELD_KEY_CHARACTERS = Pattern.compile("[^\\p{L}\\p{Nd}_.\\[\\]-]");
    private static final Pattern FIELD_KEY_SEPARATORS = Pattern.compile("[.\\[\\]]+");
    private static final Pattern OUTER_DOTS = Pattern.compile("^\\.|\\.$");

    /** Never build or expose per-field details for public authentication requests. */
    @ExceptionHandler({MethodArgumentNotValidException.class, HandlerMethodValidationException.class,
            ConstraintViolationException.class, FieldValidationException.class})
    public ResponseEntity<ApiResponse<Void>> handleValidation(Exception exception) {
        log.warn("Validation rejected request with HTTP 400 [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), exception.getClass().getSimpleName());
        Map<String, List<String>> errors = shouldExposeFieldErrors() ? fieldErrors(exception) : Map.of();
        return jsonError(HttpStatus.BAD_REQUEST)
                .body(failure(FriendlyErrorMessageResolver.VALIDATION_FAILED, errors));
    }

    /** A body that cannot be read, a path or query value of the wrong type, or a missing parameter, header or cookie. */
    @ExceptionHandler({
            HttpMessageNotReadableException.class,
            MethodArgumentTypeMismatchException.class,
            ServletRequestBindingException.class})
    public ResponseEntity<ApiResponse<Void>> handleUnreadableRequest(Exception exception) {
        log.warn("Unreadable request rejected with HTTP 400 [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), NestedExceptionUtils.getMostSpecificCause(exception).getClass().getSimpleName());
        ExceptionLogUtils.debugOrigin(log, exception);
        return badRequest(FriendlyErrorMessageResolver.INVALID_REQUEST);
    }

    /**
     * An unsupported content type, HTTP method or response type: the exception's own status (415, 405 or 406) and
     * headers (such as {@code Accept} or {@code Allow}) with the generic message.
     */
    @ExceptionHandler({
            HttpMediaTypeNotSupportedException.class,
            HttpRequestMethodNotSupportedException.class,
            HttpMediaTypeNotAcceptableException.class})
    public ResponseEntity<ApiResponse<Void>> handleUnsupportedRequest(ErrorResponse exception) {
        String summary = exception instanceof Throwable throwable
                ? ExceptionLogUtils.safeSummary(throwable)
                : exception.getClass().getSimpleName();
        log.warn("Unsupported request rejected with HTTP {} [requestId={}]: {}",
                exception.getStatusCode().value(), RequestIdHolder.currentOrDash(), summary);
        return jsonError(exception.getStatusCode())
                .headers(exception.getHeaders())
                .body(failure(FriendlyErrorMessageResolver.INVALID_REQUEST));
    }

    @ExceptionHandler(ResponseStatusException.class)
    public ResponseEntity<ApiResponse<Void>> handleResponseStatusException(ResponseStatusException exception) {
        if (exception.getStatusCode().is5xxServerError()) {
            // The user only sees a friendly message, so a server-side failure reaches the log in redacted form.
            log.error("Request failed with HTTP {} [requestId={}]: {}",
                    exception.getStatusCode().value(),
                    RequestIdHolder.currentOrDash(),
                    ExceptionLogUtils.safeSummary(exception));
            ExceptionLogUtils.debugOrigin(log, exception);
        }
        String message = FriendlyErrorMessageResolver.resolve(exception.getStatusCode(), exception.getReason());
        return jsonError(exception.getStatusCode()).headers(exception.getHeaders()).body(failure(message));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<ApiResponse<Void>> handleIllegalArgumentException(IllegalArgumentException exception) {
        log.warn("Illegal argument rejected request with HTTP 400 [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), ExceptionLogUtils.safeSummary(exception));
        ExceptionLogUtils.debugOrigin(log, exception);
        return badRequest(FriendlyErrorMessageResolver.INVALID_REQUEST);
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<ApiResponse<Void>> handleNoResourceFoundException() {
        return jsonError(HttpStatus.NOT_FOUND)
                .body(failure(FriendlyErrorMessageResolver.NOT_FOUND));
    }

    /** Also handles {@link MaxUploadSizeExceededException}, a MultipartException itself. */
    @ExceptionHandler(MultipartException.class)
    public ResponseEntity<ApiResponse<Void>> handleMultipartException(MultipartException exception) {
        if (exception.contains(MaxUploadSizeExceededException.class)) {
            return jsonError(HttpStatus.PAYLOAD_TOO_LARGE)
                    .body(failure(FriendlyErrorMessageResolver.UPLOAD_TOO_LARGE));
        }
        log.warn("Multipart request rejected with HTTP 400 [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), NestedExceptionUtils.getMostSpecificCause(exception).getClass().getSimpleName());
        ExceptionLogUtils.debugOrigin(log, exception);
        return badRequest(FriendlyErrorMessageResolver.UPLOAD_FAILED);
    }

    /** A required multipart part (for example {@code file}) is missing: a client error, not a server fault. */
    @ExceptionHandler(MissingServletRequestPartException.class)
    public ResponseEntity<ApiResponse<Void>> handleMissingServletRequestPartException(
            MissingServletRequestPartException exception) {
        log.warn("Missing multipart part rejected with HTTP 400 [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), exception.getRequestPartName());
        return badRequest(FriendlyErrorMessageResolver.UPLOAD_FAILED);
    }

    /**
     * A database constraint or a concurrent transaction refused the write: a stale version, a deadlock or a lock wait
     * that timed out. Trying again is the answer, so it is a conflict, not a server fault.
     */
    @ExceptionHandler({DataIntegrityViolationException.class, ConcurrencyFailureException.class})
    public ResponseEntity<ApiResponse<Void>> handleDataConflict(DataAccessException exception) {
        log.warn("Database conflict rejected request [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), exception.getMostSpecificCause().getClass().getSimpleName());
        ExceptionLogUtils.debugOrigin(log, exception);
        return jsonError(HttpStatus.CONFLICT)
                .body(failure(FriendlyErrorMessageResolver.CONFLICT));
    }

    /**
     * The database cannot be reached. After a 503 the web app asks the health check, which says so too, and opens its
     * maintenance page.
     */
    @ExceptionHandler({CannotCreateTransactionException.class, DataAccessResourceFailureException.class})
    public ResponseEntity<ApiResponse<Void>> handleDatabaseUnreachable(RuntimeException exception) {
        log.error("Database unreachable [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), ExceptionLogUtils.safeSummary(exception));
        ExceptionLogUtils.debugOrigin(log, exception);
        return jsonError(HttpStatus.SERVICE_UNAVAILABLE)
                .body(failure(FriendlyErrorMessageResolver.SERVER_UNAVAILABLE));
    }

    /** Client closed the connection mid-stream (video seeking, aborted SSE): nothing can be written back. */
    @ExceptionHandler(AsyncRequestNotUsableException.class)
    public ResponseEntity<Void> handleClientDisconnect(AsyncRequestNotUsableException exception) {
        log.debug("Client disconnected before response finished [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), ExceptionLogUtils.safeSummary(exception));
        return null;
    }

    /**
     * A connection the learner closed during a chat answer, in the words of Windows: Spring does not recognise them and
     * passes on the plain I/O error, in an asynchronous dispatch. Any other I/O error is a fault of the server.
     */
    @ExceptionHandler(IOException.class)
    public ResponseEntity<ApiResponse<Void>> handleInputOutput(IOException exception, HttpServletRequest request) {
        if (request.getDispatcherType() != DispatcherType.ASYNC) {
            return handleGenericException(exception);
        }
        log.debug("Client disconnected before the answer was complete [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), ExceptionLogUtils.safeSummary(exception));
        return null;
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ApiResponse<Void>> handleGenericException(Exception exception) {
        Throwable cause = NestedExceptionUtils.getMostSpecificCause(exception);
        String summary = cause == exception
                ? ExceptionLogUtils.safeSummary(exception)
                : ExceptionLogUtils.safeSummary(exception) + " (cause=" + ExceptionLogUtils.safeSummary(cause) + ")";
        log.error("Unhandled exception caught by GlobalExceptionHandler [requestId={}]: {}",
                RequestIdHolder.currentOrDash(), summary);
        ExceptionLogUtils.debugOrigin(log, exception);
        return jsonError(HttpStatus.INTERNAL_SERVER_ERROR)
                .body(failure(FriendlyErrorMessageResolver.SERVER_UNAVAILABLE));
    }

    /** Successful requests may produce a stream or a file. The API error envelope always uses JSON. */
    private static ResponseEntity.BodyBuilder jsonError(HttpStatusCode status) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_JSON);
    }

    private static ResponseEntity<ApiResponse<Void>> badRequest(String message) {
        return jsonError(HttpStatus.BAD_REQUEST).body(failure(message));
    }

    /** Conversion failures include internal Java type names. Only expose user-facing constraint messages. */
    private static Map<String, List<String>> fieldErrors(Exception exception) {
        Map<String, List<String>> errors = new LinkedHashMap<>();
        switch (exception) {
            case FieldValidationException service -> service.fieldErrors().forEach((field, messages) ->
                    messages.forEach(message -> addFieldError(errors, field, message)));
            case ConstraintViolationException constraints -> constraints.getConstraintViolations().forEach(violation ->
                    addFieldError(errors, lastPathSegment(violation.getPropertyPath()), violation.getMessage()));
            case MethodArgumentNotValidException body -> body.getFieldErrors().forEach(error ->
                    addConstraint(errors, error, null));
            case HandlerMethodValidationException method -> method.getParameterValidationResults().forEach(result ->
                    result.getResolvableErrors().forEach(error ->
                            addConstraint(errors, error, result.getMethodParameter().getParameterName())));
            default -> { }
        }
        return errors;
    }

    private static void addConstraint(Map<String, List<String>> errors, MessageSourceResolvable error, String field) {
        if (error instanceof FieldError binding) {
            if (binding.isBindingFailure()) {
                return;
            }
            field = binding.getField();
        }
        addFieldError(errors, field, error.getDefaultMessage());
    }

    private static void addFieldError(Map<String, List<String>> fieldErrors, String field, String message) {
        String safeField = normalizeFieldKey(field);
        if (safeField == null || safeField.length() > MAX_FIELD_KEY_LENGTH || message == null || message.isBlank()) {
            return;
        }
        fieldErrors.computeIfAbsent(safeField, ignored -> new ArrayList<>())
                .add(message.strip());
    }

    /**
     * Letters, digits, {@code _} and {@code -}, with each run of {@code . [ ]} as one dot ({@code items[0].name}
     * becomes {@code items.0.name}) and none at the ends; {@code null} when nothing remains.
     */
    private static String normalizeFieldKey(String field) {
        if (field == null) {
            return null;
        }
        String safe = UNSAFE_FIELD_KEY_CHARACTERS.matcher(field).replaceAll("");
        safe = FIELD_KEY_SEPARATORS.matcher(safe).replaceAll(".");
        safe = OUTER_DOTS.matcher(safe).replaceAll("");
        return safe.isEmpty() ? null : safe;
    }

    private static String lastPathSegment(Path path) {
        String last = null;
        for (Path.Node node : path) {
            if (node.getName() != null && !node.getName().isBlank()) {
                last = node.getName();
            }
        }
        return last;
    }

    private static boolean shouldExposeFieldErrors() {
        return RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attributes
                && !SecurityConfig.PUBLIC_POST_ENDPOINTS.contains(
                        UrlPathHelper.defaultInstance.getPathWithinApplication(attributes.getRequest()));
    }
}
