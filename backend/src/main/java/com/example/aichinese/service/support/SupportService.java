package com.example.aichinese.service.support;

import static org.springframework.http.HttpStatus.BAD_REQUEST;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.FORBIDDEN;
import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.time.Instant;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.function.Supplier;

import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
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
import com.example.aichinese.dto.support.LearnerSupport;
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
import com.example.aichinese.entity.enums.EnumLookups;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.entity.enums.SupportClosedBy;
import com.example.aichinese.entity.enums.SupportDeliveryStatus;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.entity.enums.SupportRequesterRole;
import com.example.aichinese.entity.enums.SupportTopic;
import com.example.aichinese.exception.FriendlyErrorMessageResolver;
import com.example.aichinese.repository.NotificationRepository;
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
 * Learners share a private thread with staff, including for requests sent from lessons. Visitors receive email only.
 *
 * <p>New requests and follow-ups are OPEN. An answer starts a seven-day window in ANSWERED. The owner or an
 * admin can close a request sooner. Admins can reopen a SOLVED request. Queue maintenance expires requests
 * in batches, and reads and writes also check the individual deadline.</p>
 */
@Service
@RequiredArgsConstructor
public class SupportService {

    private static final PageRequest AUTO_CLOSE_BATCH = PageRequest.of(0, 500);
    private static final int VISITOR_SUBJECT_LENGTH = 80;
    public static final String TARGET_TYPE = "SupportRequest";
    private static final String ADMIN_SUPPORT_PATH = "/admin/support";
    private static final String NOT_FOUND_MESSAGE = "Support request was not found.";
    private static final String CLOSED_TITLE = "Support request closed";
    private static final String REOPENED_TITLE = "Support request reopened";
    private static final String REPLIED_TITLE = "Support replied";
    private static final String SOLVED_REQUEST = "This request is solved. Reopen it first if you need to reply.";
    /** Whoever has waited longest for an answer comes first. */
    private static final Sort OPEN_ORDER = Sort.by(Sort.Order.asc("waitingSince"), Sort.Order.asc("id"));
    /** Answered requests wait for their requesters: the one left longest, which closes first, leads. */
    private static final Sort ANSWERED_ORDER = Sort.by(Sort.Order.asc("updatedAt"), Sort.Order.asc("id"));
    private static final Sort SOLVED_ORDER = Sort.by(Sort.Order.desc("solvedAt"), Sort.Order.desc("id"));

    private final SupportRequestRepository requestRepository;
    private final SupportMessageRepository messageRepository;
    private final SupportRequestNumberSequence numberSequence;
    private final CurrentAccount currentAccount;
    private final FileStorageService fileStorageService;
    private final NotificationService notificationService;
    private final NotificationRepository notificationRepository;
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
        try (var staged = stageScreenshot(screenshot, form.operationId() != null)) {
            var attachmentKey = staged == null ? List.of() : staged.fingerprint();
            return transactions.writeReadCommitted(() -> {
                User requester = requireLearner(currentAccount.lock(currentUser));
                int number = receipts.run(form.operationId(), requester.getId(), List.of("support.student", form, attachmentKey),
                        Integer.class, () -> {
                            UploadedFile attachment = staged == null ? null : fileStorageService.saveStagedUpload(staged, requester);
                            return createTicket(requester, requester.getEmail(), null, form.topic(), form.subject(),
                                    form.message(), attachment, form.operationId());
                        });
                return new SupportRequestCreatedResponse(number, requester.getEmail());
            });
        }
    }

    /** Only a learner reports a problem; checked before staging the screenshot and again under the account lock. */
    private static User requireLearner(User user) {
        if (user.orderedRoleNames().noneMatch(role -> role == RoleName.STUDENT)) {
            throw new ResponseStatusException(FORBIDDEN, FriendlyErrorMessageResolver.PERMISSION_DENIED);
        }
        return user;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PageResponse<LearnerSupport.Ticket> mine(SecurityUserDetails currentUser, int page, int size) {
        Long owner = requireLearner(currentAccount.require(currentUser)).getId();
        var requests = PaginationUtils.readPage(PaginationUtils.newestFirst(page, size),
                pageable -> requestRepository.findByRequesterId(owner, pageable));
        LocalDateTime now = LocalDateTime.now();
        return PageResponse.from(requests, request -> ticket(request, now));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public LearnerSupport.Conversation conversation(SecurityUserDetails currentUser, int number) {
        User owner = requireLearner(currentAccount.require(currentUser));
        return conversation(requireOwned(owner, number));
    }

    // A follow-up returns an answered ticket to the queue. One to a ticket that waits already joins it there: it keeps
    // its place, and the admins know of it. An old tab cannot revive a closed conversation, or overwrite a later staff
    // decision. Replaying a lost acknowledgement just reads the current thread.
    // Support may have asked for a screenshot: it is staged outside the locks, as in a new request.
    public LearnerSupport.Conversation followUp(
            SecurityUserDetails currentUser, int number, String body, MultipartFile screenshot, UUID operationId,
            Long lastMessageId, Instant expectedUpdatedAt) {
        transactions.readOnly(() -> requireOwned(requireLearner(currentAccount.require(currentUser)), number));
        try (var staged = stageScreenshot(screenshot, true)) {
            var attachmentKey = staged == null ? List.of() : staged.fingerprint();
            return transactions.writeReadCommitted(() -> {
                User owner = requireLearner(currentAccount.lock(currentUser));
                SupportRequest request = requireOwned(owner, number);
                refreshWithWriteLock(request);
                receipts.run(operationId, owner.getId(), List.of("support.followUp", number, body, attachmentKey), Long.class, () -> {
                    if (request.getStatus() == SupportRequestStatus.SOLVED || request.isAutoCloseDue(LocalDateTime.now())) {
                        throw new ResponseStatusException(CONFLICT, "This request has changed. Refresh it before replying.");
                    }
                    // An additional staff answer can leave the status ANSWERED. Check it only for a new operation, and
                    // only against what the learner can read: nobody can answer a reply that never reached them.
                    requireSeen(messageRepository.latestLearnerMessageId(request.getId()), lastMessageId);
                    requireUnchanged(request, expectedUpdatedAt);
                    UploadedFile attachment = staged == null ? null : fileStorageService.saveStagedUpload(staged, owner);
                    SupportMessage message = addMessage(request, owner, false, body, attachment);
                    receipts.attachToSupportRequest(operationId, request);
                    withdrawRequesterNotice(request, REPLIED_TITLE);
                    if (request.getStatus() == SupportRequestStatus.ANSWERED) {
                        request.markWaiting();
                        notifyAdmins(request, () -> followUpDraft(request, owner.getDisplayName()));
                    } else {
                        // Staff must read it before they answer or close: their open copies are out of date now.
                        request.touch();
                    }
                    return message.getId();
                });
                requestRepository.flush();
                return conversation(request);
            });
        }
    }

    /** Learners can withdraw a pending request or confirm that an answer helped. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public LearnerSupport.Conversation solveMine(
            SecurityUserDetails currentUser, int number, long lastMessageId, UUID operationId, Instant expectedUpdatedAt) {
        User owner = requireLearner(currentAccount.lock(currentUser));
        SupportRequest request = requireOwned(owner, number);
        refreshWithWriteLock(request);
        expireIfDue(request);
        // Closing changes only the ticket. Check and return the same visible history under its lock.
        var messages = messageRepository.findLearnerMessages(request.getId());
        receipts.run(operationId, owner.getId(), List.of("support.solve", number, lastMessageId), Long.class, () -> {
            if (request.getStatus() != SupportRequestStatus.SOLVED) {
                requireSeen(messages.isEmpty() ? null : messages.getLast().id(), lastMessageId);
                requireUnchanged(request, expectedUpdatedAt);
                request.markSolved(SupportClosedBy.REQUESTER, LocalDateTime.now());
                withdrawAdminNotices(request);
                withdrawRequesterNotice(request, REPLIED_TITLE);
                withdrawRequesterNotice(request, REOPENED_TITLE);
                auditLogService.record(owner, "SUPPORT_REQUEST_SOLVED", target(request), null,
                        "The learner closed request #" + number + ".");
            }
            receipts.attachToSupportRequest(operationId, request);
            return request.getId();
        });
        requestRepository.flush();
        return new LearnerSupport.Conversation(ticket(request, LocalDateTime.now()), messages);
    }

    private SupportRequest requireOwned(User owner, int number) {
        return requestRepository.findByRequesterIdAndNumber(owner.getId(), number)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, NOT_FOUND_MESSAGE));
    }

    // Queue maintenance may not have run yet. The deadline still applies, even on read-only pages.
    private static LearnerSupport.Ticket ticket(SupportRequest request, LocalDateTime now) {
        boolean expired = request.isAutoCloseDue(now);
        return new LearnerSupport.Ticket(request.getNumber(), request.getSubject(), request.getTopic(),
                request.getCreatedAt(), expired ? SupportRequestStatus.SOLVED : request.getStatus(),
                expired ? null : request.getClosesAt(), request.getUpdatedAt());
    }

    private LearnerSupport.Conversation conversation(SupportRequest request) {
        var messages = messageRepository.findLearnerMessages(request.getId());
        return new LearnerSupport.Conversation(ticket(request, LocalDateTime.now()), messages);
    }

    // Visitor (the public Help page)

    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupportRequestCreatedResponse createForVisitor(VisitorSupportRequest form) {
        String email = form.email();
        int number = receipts.run(form.operationId(), null, List.of("support.visitor", form), Integer.class,
                () -> createTicket(null, email, form.language(), form.topic(), subjectFrom(form.message()),
                        form.message(), null, form.operationId()));
        return new SupportRequestCreatedResponse(number, email);
    }

    // Admin queue

    /**
     * One tab of the queue. {@code search} finds requests in every tab (the counts follow it) by the number a requester
     * was given ("#1041"), their name or address, or the subject.
     */
    public SupportQueueResponse queue(SupportRequestStatus status, String search, int page, int size) {
        closeExpiredRequests(LocalDateTime.now());
        String keyword = TextUtils.lowerCaseOrNull(search);
        String number = keyword == null ? null : keyword.replaceFirst("^#\\s*", "");
        return transactions.readOnly(() -> {
            PageRequest pageRequest = PaginationUtils.pageRequest(page, size)
                    .withSort(switch (status) {
                        case OPEN -> OPEN_ORDER;
                        case ANSWERED -> ANSWERED_ORDER;
                        case SOLVED -> SOLVED_ORDER;
                    });
            Map<SupportRequestStatus, Long> counts = counts(keyword, number);
            var requests = PaginationUtils.readPage(pageRequest, counts.get(status),
                    request -> requestRepository.findQueue(status, keyword, number, request));
            return new SupportQueueResponse(counts, PageResponse.from(requests, SupportService::toSummary));
        });
    }

    /** Read the status and messages in one snapshot without blocking concurrent replies. */
    public SupportRequestDetailResponse get(Long requestId) {
        var detail = transactions.readOnly(() -> {
            SupportRequest request = require(requestId);
            return request.isAutoCloseDue(LocalDateTime.now()) ? null : toDetail(request);
        });
        if (detail != null) {
            return detail;
        }
        // A reply may have extended the deadline since the read. Lock and recheck in a fresh transaction.
        return transactions.writeReadCommitted(() -> {
            SupportRequest request = entityManager.find(SupportRequest.class, requestId, LockModeType.PESSIMISTIC_WRITE);
            if (request == null) {
                throw new ResponseStatusException(NOT_FOUND, NOT_FOUND_MESSAGE);
            }
            expireIfDue(request);
            requestRepository.flush();
            return toDetail(request);
        });
    }

    /**
     * Closes expired requests in bounded keyset batches, one short transaction each, so locks never span the whole
     * backlog and concurrent modifications in one slice never prevent draining later expired rows.
     */
    private void closeExpiredRequests(LocalDateTime now) {
        long afterId = 0;
        while (true) {
            long cursor = afterId;
            List<Long> batch = transactions.writeReadCommitted(() -> {
                List<Long> ids = requestRepository.findExpiredIdsAfter(now, cursor, AUTO_CLOSE_BATCH);
                if (!ids.isEmpty()) {
                    requestRepository.closeExpired(ids, now);
                }
                return ids;
            });
            if (batch.size() < AUTO_CLOSE_BATCH.getPageSize()) {
                return;
            }
            afterId = batch.getLast();
        }
    }

    /** Commit the attempt before contacting SMTP. A retry can inspect it without sending a second email. */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public SupportRequestDetailResponse reply(SecurityUserDetails currentUser, Long requestId, String body,
            UUID operationId, Long lastMessageId, Instant expectedUpdatedAt) {
        Delivery delivery = transactions.writeReadCommitted(() -> {
            LockedSupportWrite locked = lockForWrite(currentUser, requestId);
            return receipts.runWithReference(operationId, locked.agent().getId(), List.of("support.reply", requestId, body),
                    Long.class, () -> {
                        checkLastMessage(requestId, lastMessageId);
                        requireUnchanged(locked.request(), expectedUpdatedAt);
                        return prepareReply(locked, body, operationId);
                    }, Delivery::messageId, storedId -> null);
        });
        if (delivery != null && delivery.mail() != null) {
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

    private Delivery prepareReply(LockedSupportWrite locked, String body, UUID operationId) {
        SupportRequest request = locked.request();
        if (request.getStatus() == SupportRequestStatus.SOLVED) {
            throw new ResponseStatusException(BAD_REQUEST, SOLVED_REQUEST);
        }
        User requester = request.getRequester();
        boolean canSignIn = readsInbox(requester);
        if (!emailProperties.enabled() && !canSignIn) {
            throw new ResponseStatusException(CONFLICT,
                    "Email delivery is turned off. Your reply is still in the editor.");
        }
        SupportMessage message = addMessage(request, locked.agent(), true, body, null);
        receipts.attachToSupportRequest(operationId, request);
        if (!emailProperties.enabled()) {
            publishInInbox(locked, message);
            return new Delivery(message.getId(), null);
        }
        request.markWaiting();
        String language = requester == null ? request.getRequesterLanguage() : requester.getPreferredLanguage();
        String helpLink = emailProperties.resolveFrontendUrl(
                canSignIn ? learnerPath(request) : "help?request=" + request.getNumber() + "#contact");
        return new Delivery(message.getId(), emailDispatcher.supportReply(
                requesterEmail(request), language, request.getNumber(), request.getSubject(), body, helpLink, canSignIn));
    }

    /** A deactivated learner can't sign in: like a visitor, they are reached by e-mail and write again on the Help page. */
    private static boolean readsInbox(User requester) {
        return requester != null && requester.isActive();
    }

    private static String learnerPath(SupportRequest request) {
        return "/student/support?request=" + request.getNumber();
    }

    /** Answered or closed, the request leaves the queue, and with it the admins' unread notices about it. */
    private void withdrawAdminNotices(SupportRequest request) {
        User requester = request.getRequester();
        notificationService.withdrawAdminTask(TARGET_TYPE, request.getId(), requester == null ? null : requester.getId());
    }

    private void withdrawRequesterNotice(SupportRequest request, String title) {
        if (request.getRequester() != null) {
            notificationRepository.deleteUnread(List.of(request.getRequester().getId()), TARGET_TYPE, request.getId(), title);
        }
    }

    private void publishInInbox(LockedSupportWrite locked, SupportMessage message) {
        SupportRequest request = locked.request();
        message.setDeliveryStatus(SupportDeliveryStatus.IN_APP);
        auditLogService.record(locked.agent(), "SUPPORT_REPLY_SENT", target(request), null,
                "Published a reply in the learner's support inbox for request #" + request.getNumber() + ".");
        publishAnswer(request, message.getId());
    }

    private void publishAnswer(SupportRequest request, Long messageId) {
        request.recordSupportReply(LocalDateTime.now());
        withdrawAdminNotices(request);
        if (request.getRequester() != null) {
            // An email accepted after a manual close replaces the notice that no answer was coming.
            String obsolete = request.getStatus() == SupportRequestStatus.SOLVED ? CLOSED_TITLE : REOPENED_TITLE;
            withdrawRequesterNotice(request, obsolete);
            Notification notice = NotificationService.draft(NotificationType.SUPPORT_REQUEST, REPLIED_TITLE,
                    "Read the reply to request #" + request.getNumber() + " in Support.",
                    TARGET_TYPE, request.getId(), learnerPath(request));
            notifyRequester(request, notice, messageId);
        }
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
            if (Objects.equals(messageId, messageRepository.latestMessageId(requestId))) {
                publishAnswer(request, messageId);
            }
        }
    }

    /**
     * Publishes the last reply, whose e-mail could not be confirmed, in the learner's Support inbox, so the answer
     * reaches them while mail does not. Publishing it again changes nothing.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupportRequestDetailResponse publishReply(SecurityUserDetails currentUser, Long requestId, Long messageId) {
        LockedSupportWrite locked = lockForWrite(currentUser, requestId);
        SupportRequest request = locked.request();
        SupportMessage message = messageRepository.findById(messageId)
                .filter(found -> found.isFromSupport() && found.getRequest().getId().equals(requestId))
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Reply was not found."));
        if (message.getDeliveryStatus() == SupportDeliveryStatus.UNCONFIRMED) {
            if (request.getStatus() == SupportRequestStatus.SOLVED) {
                throw new ResponseStatusException(BAD_REQUEST, SOLVED_REQUEST);
            }
            if (!readsInbox(request.getRequester())) {
                throw new ResponseStatusException(CONFLICT, "This requester can't open Support. Send the reply by email.");
            }
            // An earlier attempt would show the learner an answer that a later message has replaced.
            checkLastMessage(requestId, messageId);
            publishInInbox(locked, message);
        }
        requestRepository.flush();
        return toDetail(request);
    }

    // The request row is locked. Check after receipt lookup so retrying a committed reply stays idempotent.
    private void checkLastMessage(Long requestId, Long lastMessageId) {
        requireSeen(messageRepository.latestMessageId(requestId), lastMessageId);
    }

    private static void requireSeen(Long latestMessageId, Long lastMessageId) {
        if (lastMessageId != null && !lastMessageId.equals(latestMessageId)) {
            throw new ResponseStatusException(CONFLICT, "There are new messages. Read them before continuing.");
        }
    }

    /** Marks the request solved, answered or not; solving it again changes nothing. */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public SupportRequestDetailResponse solve(SecurityUserDetails currentUser, Long requestId, Long lastMessageId,
            Instant expectedUpdatedAt) {
        LockedSupportWrite locked = lockForWrite(currentUser, requestId);
        User agent = locked.agent();
        SupportRequest request = locked.request();
        requireUnchanged(request, expectedUpdatedAt);
        if (request.getStatus() == SupportRequestStatus.SOLVED) {
            requestRepository.flush();
            return toDetail(request);
        }
        checkLastMessage(requestId, lastMessageId);
        boolean waiting = request.getStatus() == SupportRequestStatus.OPEN;
        request.markSolved(SupportClosedBy.SUPPORT, LocalDateTime.now());
        requestRepository.flush();
        withdrawAdminNotices(request);
        withdrawRequesterNotice(request, REOPENED_TITLE);
        // The page promised the learner a reply and a notification. A visitor's request (often a repeat) ends quietly.
        if (waiting && request.getRequester() != null) {
            notifyRequester(request, closedWithoutReplyDraft(request), null);
        }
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
    public SupportRequestDetailResponse reopen(SecurityUserDetails currentUser, Long requestId, Instant expectedUpdatedAt) {
        LockedSupportWrite locked = lockForWrite(currentUser, requestId);
        User agent = locked.agent();
        SupportRequest request = locked.request();
        requireUnchanged(request, expectedUpdatedAt);
        if (request.getStatus() != SupportRequestStatus.SOLVED) {
            throw new ResponseStatusException(CONFLICT, "Only a solved request can be reopened.");
        }
        request.reopen(LocalDateTime.now());
        requestRepository.flush();
        reconcileClosureNotice(request);
        auditLogService.record(agent, "SUPPORT_REQUEST_REOPENED", target(request), null,
                "Support reopened request #" + request.getNumber() + ".");
        return toDetail(request);
    }

    /** Only correct a closure the learner has already read and has not followed up on. */
    private void reconcileClosureNotice(SupportRequest request) {
        User requester = request.getRequester();
        if (requester == null) {
            return;
        }
        Long requestId = request.getId();
        withdrawRequesterNotice(request, CLOSED_TITLE);
        if (request.getStatus() != SupportRequestStatus.OPEN) {
            return;
        }
        notificationRepository.findFirstByUserIdAndTargetTypeAndTargetIdAndTitleInOrderByIdDesc(
                        requester.getId(), TARGET_TYPE, requestId, List.of(CLOSED_TITLE, REOPENED_TITLE))
                .filter(latest -> CLOSED_TITLE.equals(latest.getTitle()))
                .filter(latest -> !messageRepository.existsByRequestIdAndFromSupportFalseAndCreatedAtAfter(
                        requestId, latest.getCreatedAt()))
                .ifPresent(latest -> notifyRequester(request, reopenedDraft(request), null));
    }

    /** A solve/reopen cycle can leave the same status and last message but invalidate an earlier Undo. */
    private static void requireUnchanged(SupportRequest request, Instant expectedUpdatedAt) {
        if (expectedUpdatedAt != null && !request.matchesUpdateTime(expectedUpdatedAt)) {
            throw new ResponseStatusException(CONFLICT, "This request changed. Review its latest status before continuing.");
        }
    }

    @Transactional(readOnly = true)
    public StoredFileDownload learnerScreenshot(SecurityUserDetails currentUser, int number, long messageId) {
        Long owner = requireLearner(currentAccount.require(currentUser)).getId();
        UploadedFile file = messageRepository.findLearnerScreenshot(owner, number, messageId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, "Requested file could not be found."));
        return fileStorageService.loadSupportScreenshot(file);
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
        return requestRepository.findByStatusOrderByWaitingSinceAscIdAsc(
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
        if (request.isAutoCloseDue(now)) {
            request.markSolved(SupportClosedBy.AUTO, now);
        }
    }

    private int createTicket(User requester, String email, String language, SupportTopic topic,
            String subject, String message, UploadedFile attachment, UUID operationId) {
        SupportRequest request = new SupportRequest();
        request.setNumber(numberSequence.nextNumber());
        request.setRequester(requester);
        request.setRequesterEmail(email);
        request.setRequesterLanguage(language);
        request.setRequesterRole(requester == null ? SupportRequesterRole.VISITOR : SupportRequesterRole.STUDENT);
        request.setTopic(topic);
        request.setSubject(subject);
        request.waitFrom(LocalDateTime.now());
        requestRepository.save(request);
        addMessage(request, requester, false, message, attachment);
        String sender = requester == null ? "A visitor (" + email + ")" : requester.getDisplayName();
        notifyAdmins(request, () -> newRequestDraft(request, sender));
        receipts.attachToSupportRequest(operationId, request);
        return request.getNumber();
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

    private FileStorageService.StagedUpload stageScreenshot(MultipartFile screenshot, boolean fingerprint) {
        if (screenshot == null || (screenshot.isEmpty() && !StringUtils.hasText(screenshot.getOriginalFilename()))) {
            return null;
        }
        return fileStorageService.stageSupportScreenshot(screenshot, fingerprint);
    }

    /** {@code sender} names who sent the request: the learner, or the visitor with the address. */
    public static Notification newRequestDraft(SupportRequest request, String sender) {
        String message = sender + " sent #" + request.getNumber() + " “" + request.getSubject()
                + "”. Reply within 2 working days.";
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, "New support request", message,
                TARGET_TYPE, request.getId(), ADMIN_SUPPORT_PATH + "?request=" + request.getId());
    }

    /** The learner answered in a request that support had answered: it waits in the queue again. */
    public static Notification followUpDraft(SupportRequest request, String sender) {
        String message = sender + " replied in #" + request.getNumber() + " “" + request.getSubject()
                + "”. Reply within 2 working days.";
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, "Support follow-up", message,
                TARGET_TYPE, request.getId(), ADMIN_SUPPORT_PATH + "?request=" + request.getId());
    }

    /** Support closed the request while the learner was waiting for a reply. */
    public static Notification closedWithoutReplyDraft(SupportRequest request) {
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, CLOSED_TITLE,
                "Support closed request #" + request.getNumber() + " without a new reply."
                        + " Send a new request if you still need help.",
                TARGET_TYPE, request.getId(), learnerPath(request));
    }

    /** Support opened a request again that the learner knows as closed. */
    public static Notification reopenedDraft(SupportRequest request) {
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, REOPENED_TITLE,
                "Request #" + request.getNumber() + " is open again. We will let you know here when support replies.",
                TARGET_TYPE, request.getId(), learnerPath(request));
    }

    private void notifyAdmins(SupportRequest request, Supplier<Notification> draft) {
        Long requestId = request.getId();
        notificationService.notifyActiveAdmins(draft, TARGET_TYPE + ":" + requestId, null,
                () -> requestRepository.findWithReadLockById(requestId)
                        .filter(current -> current.getStatus() == SupportRequestStatus.OPEN)
                        // A follow-up after an answer starts a fresh wait and sends its own notice.
                        .filter(current -> request.getWaitingSince().equals(current.getWaitingSince()))
                        .isPresent());
    }

    private void notifyRequester(SupportRequest request, Notification notice, Long replyId) {
        Long requestId = request.getId();
        notificationService.safeCreateNotification(request.getRequester(), notice, () -> {
            SupportRequest current = requestRepository.findWithReadLockById(requestId).orElse(null);
            if (current == null) {
                return false;
            }
            if (current.getUpdatedAt().equals(request.getUpdatedAt())) {
                return true;
            }
            // A status change supersedes an earlier close or reopen. The latest answer still needs reading
            // even if support closed the ticket in the meantime. Only the learner can dismiss that answer.
            return replyId != null && current.getClosedBy() != SupportClosedBy.REQUESTER
                    && replyId.equals(messageRepository.latestLearnerMessageId(requestId));
        });
    }

    private Map<SupportRequestStatus, Long> counts(String keyword, String number) {
        Map<SupportRequestStatus, Long> counts = EnumLookups.zeroCounts(SupportRequestStatus.class);
        requestRepository.groupByStatus(keyword, number).forEach(row -> counts.put(row.getStatus(), row.getCount()));
        return counts;
    }

    private SupportRequestDetailResponse toDetail(SupportRequest request) {
        List<SupportRequestDetailResponse.Message> messages = messageRepository
                .findByRequestIdOrderByIdAsc(request.getId()).stream()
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
        return new SupportRequestDetailResponse(toSummary(request), requester == null ? null : requester.getId(),
                readsInbox(requester), messages);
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
                request.getStatus() == SupportRequestStatus.OPEN ? request.getWaitingSince() : null,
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
                        BAD_REQUEST, FriendlyErrorMessageResolver.VALIDATION_FAILED));
    }

    private static AuditTarget target(SupportRequest request) {
        return new AuditTarget(TARGET_TYPE, request.getId(), "#" + request.getNumber() + " " + request.getSubject());
    }

    private SupportRequest require(Long requestId) {
        return requestRepository.findDetailedById(requestId)
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, NOT_FOUND_MESSAGE));
    }
}
