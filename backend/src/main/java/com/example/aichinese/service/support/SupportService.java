package com.example.aichinese.service.support;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.FORBIDDEN;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.LocalDateTime;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.config.EmailProperties;
import com.example.aichinese.dto.PageResponse;
import com.example.aichinese.dto.support.CreateSupportRequest;
import com.example.aichinese.dto.support.SupportQueueResponse;
import com.example.aichinese.dto.support.SupportRequestCreatedResponse;
import com.example.aichinese.dto.support.SupportRequestDetailResponse;
import com.example.aichinese.dto.support.SupportRequestSummaryResponse;
import com.example.aichinese.dto.support.VisitorSupportRequest;
import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.SupportMessage;
import com.example.aichinese.entity.SupportRequest;
import com.example.aichinese.entity.UploadedFile;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.entity.enums.SupportClosedBy;
import com.example.aichinese.entity.enums.SupportDeliveryStatus;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.entity.enums.SupportRequesterRole;
import com.example.aichinese.entity.enums.SupportTopic;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.repository.SupportMessageRepository;
import com.example.aichinese.repository.SupportRequestRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.AuditLogService;
import com.example.aichinese.service.AuditLogService.AuditTarget;
import com.example.aichinese.service.FileStorageService;
import com.example.aichinese.service.NotificationService;
import com.example.aichinese.service.OperationReceipts;
import com.example.aichinese.service.StoredFileDownload;
import com.example.aichinese.service.TransactionRunner;
import com.example.aichinese.service.TransactionalEmailDispatcher;
import com.example.aichinese.service.TransactionalEmailDispatcher.EmailDeliveryRequested;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.util.PaginationUtils;
import com.example.aichinese.util.TextUtils;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityNotFoundException;
import jakarta.persistence.LockModeType;
import lombok.RequiredArgsConstructor;

/**
 * Support requests: a learner's "Report a problem" and a visitor's message on the public Help page, answered by admins
 * in the Support queue. Support's replies go to the requester by e-mail (learners have no support pages).
 *
 * <p>A request is OPEN while it waits for support, ANSWERED after a support reply and SOLVED when support marks it
 * solved (with or without a reply; a solved request can be reopened, the Undo of "Mark as solved"). An answered request
 * closes 7 days after the last support reply. Reading the queue closes expired requests in bounded batches. A write
 * checks the expiry of the request it locks.</p>
 */
@Service
@RequiredArgsConstructor
public class SupportService {

    private static final int AUTO_CLOSE_BATCH_SIZE = 500;
    private static final int VISITOR_SUBJECT_LENGTH = 80;
    public static final String TARGET_TYPE = "SupportRequest";
    private static final String ADMIN_SUPPORT_PATH = "/admin/support";
    private static final String NOT_FOUND_MESSAGE = "Support request was not found.";

    private final SupportRequestRepository requestRepository;
    private final SupportMessageRepository messageRepository;
    private final SupportRequestNumberSequence numberSequence;
    private final CurrentAccount currentAccount;
    private final FileStorageService fileStorageService;
    private final NotificationService notificationService;
    private final AuditLogService auditLogService;
    private final TransactionalEmailDispatcher emailDispatcher;
    private final EmailProperties emailProperties;
    private final EntityManager entityManager;
    private final TransactionRunner transactions;
    private final OperationReceipts receipts;

    // A learner ("Report a problem")

    /**
     * Checks the account role and stages any screenshot to disk outside database locks, then persists the request
     * and allocates its sequential number in a short READ_COMMITTED transaction.
     */
    public SupportRequestCreatedResponse create(
            SecurityUserDetails currentUser, CreateSupportRequest form, MultipartFile screenshot) {
        transactions.readOnly(() -> requireLearner(currentAccount.require(currentUser)));
        try (var staged = stageScreenshot(screenshot)) {
            var attachmentKey = staged != null && form.operationId() != null ? staged.fingerprint() : List.of();
            return transactions.writeReadCommitted(() -> {
                User requester = requireLearner(currentAccount.lock(currentUser));
                int number = receipts.run(form.operationId(), requester.getId(), List.of("support.student", form, attachmentKey),
                        Integer.class, () -> {
                            UploadedFile attachment = staged == null ? null : fileStorageService.saveStagedUpload(staged, requester);
                            SupportRequest request = newRequest(requester, requester.getEmail(), null,
                                    SupportRequesterRole.STUDENT, form.topic(), form.subject());
                            addMessage(request, requester, false, form.message(), attachment);
                            notifyAdminsOfNewRequest(request, requester.getDisplayName());
                            receipts.attachToSupportRequest(form.operationId(), request);
                            return request.getNumber();
                        });
                return new SupportRequestCreatedResponse(number, requester.getEmail());
            });
        }
    }

    /** Only a learner reports a problem; checked before staging the screenshot and again under the account lock. */
    private static User requireLearner(User user) {
        if (user.requirePrimaryRole() != RoleName.STUDENT) {
            throw new ResponseStatusException(FORBIDDEN, FriendlyErrorMessageResolver.permissionDeniedMessage());
        }
        return user;
    }

    // Visitor (the public Help page)

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupportRequestCreatedResponse createForVisitor(VisitorSupportRequest form) {
        String email = form.email();
        int number = receipts.run(form.operationId(), null, List.of("support.visitor", form), Integer.class, () -> {
            SupportRequest request = newRequest(null, email, form.language(), SupportRequesterRole.VISITOR, form.topic(),
                    subjectFrom(form.message()));
            addMessage(request, null, false, form.message(), null);
            notifyAdminsOfNewRequest(request, "A visitor (" + email + ")");
            receipts.attachToSupportRequest(form.operationId(), request);
            return request.getNumber();
        });
        return new SupportRequestCreatedResponse(number, email);
    }

    // Admin queue

    public SupportQueueResponse queue(SupportRequestStatus status, int page, int size) {
        closeExpiredRequests(LocalDateTime.now());
        return transactions.readOnly(() -> {
            PageRequest pageRequest = PaginationUtils.pageRequest(page, size);
            Map<SupportRequestStatus, Long> counts = counts();
            long total = counts.getOrDefault(status, 0L);
            List<SupportRequest> requests = List.of();
            if (pageRequest.getOffset() < total && pageRequest.getOffset() <= Integer.MAX_VALUE) {
                requests = status == SupportRequestStatus.SOLVED
                        ? requestRepository.findByStatusOrderBySolvedAtDescIdDesc(status, pageRequest)
                        : requestRepository.findByStatusOrderByUpdatedAtAscIdAsc(status, pageRequest);
            }
            return new SupportQueueResponse(counts, new PageResponse<>(
                    requests.stream().map(SupportService::toSummary).toList(), pageRequest.getPageNumber(),
                    pageRequest.getPageSize(), total));
        });
    }

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupportRequestDetailResponse get(Long requestId) {
        SupportRequest request = require(requestId);
        if (isAutoCloseDue(request, LocalDateTime.now())) {
            refreshWithWriteLock(request);
            expireIfDue(request);
        }
        return toDetail(request);
    }

    /**
     * Closes expired requests in bounded keyset batches, one short transaction each, so locks never span the whole
     * backlog and concurrent modifications in one slice never prevent draining later expired rows.
     */
    private void closeExpiredRequests(LocalDateTime now) {
        PageRequest autoCloseBatch = PageRequest.of(0, AUTO_CLOSE_BATCH_SIZE);
        long afterId = 0L;
        while (true) {
            long cursor = afterId;
            Long nextAfterId = transactions.writeReadCommitted(() -> {
                List<Long> batch = requestRepository.findExpiredIdsAfter(now, cursor, autoCloseBatch);
                if (batch.isEmpty()) {
                    return null;
                }
                closeExpiredLocked(batch, now);
                return batch.size() == AUTO_CLOSE_BATCH_SIZE ? batch.getLast() : null;
            });
            if (nextAfterId == null || nextAfterId <= afterId) {
                return;
            }
            afterId = nextAfterId;
        }
    }

    private void closeExpiredLocked(List<Long> candidateIds, LocalDateTime now) {
        List<Long> lockedIds = requestRepository.lockIdsInOrder(candidateIds);
        if (lockedIds.isEmpty()) {
            return;
        }
        List<Long> expiredIds = requestRepository.findExpiredIdsIn(lockedIds, now);
        if (!expiredIds.isEmpty()) {
            requestRepository.closeLockedByIds(expiredIds, now);
        }
    }

    /** Commit the attempt before contacting SMTP. A retry can inspect it without sending a second email. */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public SupportRequestDetailResponse reply(SecurityUserDetails currentUser, Long requestId, String body, UUID operationId) {
        Delivery delivery = transactions.writeReadCommitted(() -> prepareReply(currentUser, requestId, body, operationId));
        if (delivery != null) {
            boolean accepted = emailDispatcher.send(delivery.mail());
            transactions.writeReadCommitted(() -> finishDelivery(requestId, delivery.messageId(), accepted));
        }
        return transactions.readOnly(() -> {
            currentAccount.require(currentUser);
            return toDetail(require(requestId));
        });
    }

    private record Delivery(long messageId, EmailDeliveryRequested mail) {
    }

    private Delivery prepareReply(SecurityUserDetails currentUser, Long requestId, String body, UUID operationId) {
        LockedSupportWrite locked = lockForWrite(currentUser, requestId);
        User agent = locked.agent();
        SupportRequest request = locked.request();
        var input = List.of("support.reply", requestId, body);
        if (receipts.completed(operationId, agent.getId(), input, Long.class).isPresent()) {
            return null;
        }
        if (request.getStatus() == SupportRequestStatus.SOLVED) {
            throw new ResponseStatusException(BAD_REQUEST,
                    "This request is solved. Reopen it first if you need to reply.");
        }
        if (!emailProperties.enabled()) {
            throw new ResponseStatusException(CONFLICT,
                    "Email delivery is turned off. Your reply is still in the editor.");
        }
        long messageId = receipts.run(operationId, agent.getId(), input, Long.class, () -> {
            SupportMessage message = addMessage(request, agent, true, body, null);
            receipts.attachToSupportRequest(operationId, request);
            request.setStatus(SupportRequestStatus.OPEN);
            request.setLastSupportReplyAt(null);
            request.setClosesAt(null);
            request.setUpdatedAt(LocalDateTime.now());
            return message.getId();
        });
        User requester = request.getRequester();
        String language = requester == null ? request.getRequesterLanguage() : requester.getPreferredLanguage();
        String helpLink = emailProperties.resolveFrontendUrl("help#contact");
        return new Delivery(messageId, emailDispatcher.supportReply(
                requesterEmail(request), language, request.getNumber(), request.getSubject(), body, helpLink));
    }

    private void finishDelivery(Long requestId, long messageId, boolean accepted) {
        SupportRequest request = entityManager.find(SupportRequest.class, requestId, LockModeType.PESSIMISTIC_WRITE);
        if (request == null) {
            return;
        }
        SupportMessage message = messageRepository.findById(messageId).orElseThrow();
        message.setDeliveryStatus(accepted ? SupportDeliveryStatus.ACCEPTED : SupportDeliveryStatus.UNCONFIRMED);
        if (accepted) {
            auditLogService.record(message.getAuthor(), "SUPPORT_REPLY_SENT", target(request), null,
                    "Email transport accepted the reply to request #" + request.getNumber() + ".");
            if (Objects.equals(messageId, messageRepository.latestReplyId(requestId))) {
                request.recordSupportReply(LocalDateTime.now());
            }
        }
    }

    /** Marks the request solved, answered or not; solving it again changes nothing. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupportRequestDetailResponse solve(SecurityUserDetails currentUser, Long requestId) {
        LockedSupportWrite locked = lockForWrite(currentUser, requestId);
        User agent = locked.agent();
        SupportRequest request = locked.request();
        if (request.getStatus() == SupportRequestStatus.SOLVED) {
            return toDetail(request);
        }
        request.markSolved(SupportClosedBy.SUPPORT, LocalDateTime.now());
        auditLogService.record(agent, "SUPPORT_REQUEST_SOLVED", target(request), null,
                "Support marked request #" + request.getNumber() + " as solved.");
        return toDetail(request);
    }

    /**
     * Reopens a solved request (the Undo of "Mark as solved"): back to ANSWERED when support has replied, otherwise to
     * OPEN. An answered request closes by itself 7 days after the last support reply again, or 7 days after reopening
     * when that time has passed.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupportRequestDetailResponse reopen(SecurityUserDetails currentUser, Long requestId) {
        LockedSupportWrite locked = lockForWrite(currentUser, requestId);
        User agent = locked.agent();
        SupportRequest request = locked.request();
        if (request.getStatus() != SupportRequestStatus.SOLVED) {
            throw new ResponseStatusException(CONFLICT, "Only a solved request can be reopened.");
        }
        request.reopen(LocalDateTime.now());
        auditLogService.record(agent, "SUPPORT_REQUEST_REOPENED", target(request), null,
                "Support reopened request #" + request.getNumber() + ".");
        return toDetail(request);
    }

    public StoredFileDownload attachment(Long messageId) {
        UploadedFile attachment = messageRepository.findAttachmentByMessageId(messageId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Requested file could not be found."));
        return fileStorageService.loadSupportScreenshot(attachment);
    }

    /** Requests waiting for support (the admin Support badge and dashboard); closing never changes OPEN ones. */
    @Transactional(readOnly = true)
    public long countOpen() {
        return requestRepository.countByStatus(SupportRequestStatus.OPEN);
    }

    /** The oldest requests waiting for support, for the admin dashboard. */
    @Transactional(readOnly = true)
    public List<SupportRequestSummaryResponse> oldestOpen(int limit) {
        return requestRepository.findByStatusOrderByUpdatedAtAscIdAsc(
                        SupportRequestStatus.OPEN, PaginationUtils.pageRequest(0, limit)).stream()
                .map(SupportService::toSummary)
                .toList();
    }

    private record LockedSupportWrite(User agent, SupportRequest request) {
    }

    /**
     * The request and acting admin, locked for a write. Account locks precede the request, matching deletion and admin
     * status changes. READ_COMMITTED on the HTTP write operations also lets their returned thread include replies
     * committed while waiting for these locks. Expire just this request: a reply must not first lock every expired
     * request through the queue's bulk update.
     */
    private LockedSupportWrite lockForWrite(SecurityUserDetails currentUser, Long requestId) {
        SupportRequest request = require(requestId);
        User requester = request.getRequester();
        User actor = currentAccount.lockWith(currentUser, requester);
        if (requester != null && requester.getDeletedAt() != null) {
            throw new ResponseStatusException(NOT_FOUND, NOT_FOUND_MESSAGE);
        }
        // No account lock guards a visitor's request, yet deleting the account with its address removes it (under the
        // request's lock): a write that waited for that lock, or came after it, finds no request.
        refreshWithWriteLock(request);
        expireIfDue(request);
        return new LockedSupportWrite(actor, request);
    }

    private void refreshWithWriteLock(SupportRequest request) {
        try {
            entityManager.refresh(request, LockModeType.PESSIMISTIC_WRITE);
        } catch (EntityNotFoundException deleted) {
            throw new ResponseStatusException(NOT_FOUND, NOT_FOUND_MESSAGE, deleted);
        }
    }

    private void expireIfDue(SupportRequest request) {
        LocalDateTime now = LocalDateTime.now();
        if (isAutoCloseDue(request, now)) {
            request.markSolved(SupportClosedBy.AUTO, now);
        }
    }

    private static boolean isAutoCloseDue(SupportRequest request, LocalDateTime now) {
        return request.getStatus() == SupportRequestStatus.ANSWERED
                && request.getClosesAt() != null
                && !request.getClosesAt().isAfter(now);
    }

    private SupportRequest newRequest(User requester, String email, String language, SupportRequesterRole role,
            SupportTopic topic, String subject) {
        SupportRequest request = new SupportRequest();
        request.setNumber(numberSequence.nextNumber());
        request.setRequester(requester);
        request.setRequesterEmail(email);
        request.setRequesterLanguage(language);
        request.setRequesterRole(role);
        request.setTopic(topic);
        request.setSubject(subject);
        return requestRepository.saveAndFlush(request);
    }

    /**
     * Saves a message. A reply from support starts PENDING (its e-mail is not sent yet), a requester's message has no
     * delivery status: both set before the save, which INSERTs at once (IDENTITY ids) under
     * {@code chk_support_messages_delivery_status}.
     */
    private SupportMessage addMessage(SupportRequest request, User author, boolean fromSupport, String body, UploadedFile attachment) {
        SupportMessage message = new SupportMessage();
        message.setRequest(request);
        message.setAuthor(author);
        message.setFromSupport(fromSupport);
        message.setDeliveryStatus(fromSupport ? SupportDeliveryStatus.PENDING : null);
        message.setBody(body);
        message.setAttachment(attachment);
        return messageRepository.save(message);
    }

    private FileStorageService.StagedUpload stageScreenshot(MultipartFile screenshot) {
        if (screenshot == null || (screenshot.isEmpty() && !StringUtils.hasText(screenshot.getOriginalFilename()))) {
            return null;
        }
        return fileStorageService.stageSupportScreenshot(screenshot);
    }

    /** {@code sender} names who sent the request: the learner, or the visitor with the address. */
    public static Notification newRequestDraft(SupportRequest request, String sender) {
        String message = sender + " sent #" + request.getNumber() + " “" + request.getSubject()
                + "”. Reply within 2 working days.";
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, "New support request", message,
                TARGET_TYPE, request.getId(), ADMIN_SUPPORT_PATH + "?request=" + request.getId());
    }

    private void notifyAdminsOfNewRequest(SupportRequest request, String sender) {
        Long requestId = request.getId();
        notificationService.notifyActiveAdmins(() -> newRequestDraft(request, sender),
                TARGET_TYPE + ":" + requestId, () -> requestRepository.findIdWithReadLock(requestId).isPresent());
    }

    private Map<SupportRequestStatus, Long> counts() {
        Map<SupportRequestStatus, Long> counts = new EnumMap<>(SupportRequestStatus.class);
        for (SupportRequestStatus status : SupportRequestStatus.values()) {
            counts.put(status, 0L);
        }
        requestRepository.groupByStatus().forEach(row -> counts.put(row.getStatus(), row.getCount()));
        return counts;
    }

    private SupportRequestDetailResponse toDetail(SupportRequest request) {
        List<SupportRequestDetailResponse.Message> messages = messageRepository
                .findByRequestIdOrderByCreatedAtAscIdAsc(request.getId()).stream()
                .map(message -> new SupportRequestDetailResponse.Message(
                        message.getId(),
                        message.isFromSupport(),
                        message.getAuthor() == null ? null : message.getAuthor().getDisplayName(),
                        message.getBody(),
                        message.getCreatedAt(),
                        message.getDeliveryStatus(),
                        message.getAttachment() == null ? null : new SupportRequestDetailResponse.Attachment(
                                message.getAttachment().getFileName(),
                                message.getAttachment().getFileSize())))
                .toList();
        User requester = request.getRequester();
        return new SupportRequestDetailResponse(toSummary(request), requester == null ? null : requester.getId(), messages);
    }

    private static SupportRequestSummaryResponse toSummary(SupportRequest request) {
        User requester = request.getRequester();
        return new SupportRequestSummaryResponse(
                request.getId(),
                request.getNumber(),
                request.getTopic(),
                request.getSubject(),
                request.getStatus(),
                requester == null ? null : requester.getDisplayName(),
                requesterEmail(request),
                request.getRequesterRole(),
                request.getCreatedAt(),
                request.getUpdatedAt(),
                request.getClosesAt(),
                request.getSolvedAt(),
                request.getClosedBy());
    }

    /** The learner's current address, or the address a visitor wrote from. */
    private static String requesterEmail(SupportRequest request) {
        User requester = request.getRequester();
        return requester == null ? request.getRequesterEmail() : requester.getEmail();
    }

    /**
     * The visitor form has no subject: the first non-blank line of the message (see {@code VisitorSupportRequest}),
     * shortened, stands in for it.
     */
    private static String subjectFrom(String message) {
        return message.lines()
                .map(line -> TextUtils.truncateWithEllipsis(line, VISITOR_SUBJECT_LENGTH))
                .filter(Objects::nonNull)
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(
                        BAD_REQUEST, FriendlyErrorMessageResolver.validationFailedMessage()));
    }

    private static AuditTarget target(SupportRequest request) {
        return new AuditTarget(TARGET_TYPE, request.getId(), "#" + request.getNumber() + " " + request.getSubject());
    }

    private SupportRequest require(Long requestId) {
        return requestRepository.findDetailedById(requestId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, NOT_FOUND_MESSAGE));
    }
}
