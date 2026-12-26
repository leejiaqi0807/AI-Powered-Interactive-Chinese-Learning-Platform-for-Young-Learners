package com.example.aichinese.service.support;

import static com.example.aichinese.service.support.SupportService.TARGET_TYPE;

import java.util.List;
import java.util.function.Supplier;

import org.springframework.stereotype.Component;

import com.example.aichinese.entity.Notification;
import com.example.aichinese.entity.SupportRequest;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.enums.NotificationType;
import com.example.aichinese.entity.enums.SupportClosedBy;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.repository.NotificationRepository;
import com.example.aichinese.repository.SupportMessageRepository;
import com.example.aichinese.repository.SupportRequestRepository;
import com.example.aichinese.service.NotificationService;

import lombok.RequiredArgsConstructor;

/**
 * The in-app notices about support requests. Admins are told of a request that waits for them, and its learner of an
 * answer, of a close without one and of a closed request that is open again. A visitor has no inbox.
 *
 * <p>{@link SupportService} says what happened, in the transaction that changed the request. Unread notices that no
 * longer hold are taken back in that transaction. A new one is written after it commits, if it still holds then, and
 * never fails it ({@link NotificationService#safeCreateNotification}). The texts are stored in English and translated by
 * the notifications catalogue (serverMessageRows/notifications.ts).</p>
 */
@Component
@RequiredArgsConstructor
public class SupportNotices {

    private static final String CLOSED_TITLE = "Support request closed";
    private static final String REOPENED_TITLE = "Support request reopened";
    private static final String REPLIED_TITLE = "Support replied";

    private final NotificationService notificationService;
    private final NotificationRepository notificationRepository;
    private final SupportRequestRepository requestRepository;
    private final SupportMessageRepository messageRepository;

    /** Where a learner reads the request. The e-mail with a reply links there too. */
    static String learnerPath(SupportRequest request) {
        return "/student/support?request=" + request.getNumber();
    }

    private static String adminPath(SupportRequest request) {
        return "/admin/support?request=" + request.getId();
    }

    /** {@code sender} names who sent the request: the learner, or the visitor with the address. */
    public static Notification newRequestDraft(SupportRequest request, String sender) {
        String message = sender + " sent #" + request.getNumber() + " “" + request.getSubject()
                + "”. Reply within 2 working days.";
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, "New support request", message,
                TARGET_TYPE, request.getId(), adminPath(request));
    }

    /** The learner answered in a request that support had answered: it waits in the queue again. */
    private static Notification followUpDraft(SupportRequest request, String sender) {
        String message = sender + " replied in #" + request.getNumber() + " “" + request.getSubject()
                + "”. Reply within 2 working days.";
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, "Support follow-up", message,
                TARGET_TYPE, request.getId(), adminPath(request));
    }

    private static Notification repliedDraft(SupportRequest request) {
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, REPLIED_TITLE,
                "Read the reply to request #" + request.getNumber() + " in Support.",
                TARGET_TYPE, request.getId(), learnerPath(request));
    }

    /** Support closed the request while the learner was waiting for a reply. */
    private static Notification closedWithoutReplyDraft(SupportRequest request) {
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, CLOSED_TITLE,
                "Support closed request #" + request.getNumber() + " without a new reply."
                        + " Send a new request if you still need help.",
                TARGET_TYPE, request.getId(), learnerPath(request));
    }

    /** Support opened a request again that the learner knows as closed. */
    private static Notification reopenedDraft(SupportRequest request) {
        return NotificationService.draft(NotificationType.SUPPORT_REQUEST, REOPENED_TITLE,
                "Request #" + request.getNumber() + " is open again. We will let you know here when support replies.",
                TARGET_TYPE, request.getId(), learnerPath(request));
    }

    void requestSent(SupportRequest request) {
        User requester = request.getRequester();
        String sender = requester == null
                ? "A visitor (" + request.getRequesterEmail() + ")" : requester.getDisplayName();
        notifyAdmins(request, () -> newRequestDraft(request, sender));
    }

    /** The learner writes in the request, so they have read its answer. */
    void answerRead(SupportRequest request) {
        withdrawRequesterNotice(request, REPLIED_TITLE);
    }

    /** The learner's message returned an answered request to the queue. */
    void followUpSent(SupportRequest request) {
        String sender = request.getRequester().getDisplayName();
        notifyAdmins(request, () -> followUpDraft(request, sender));
    }

    /** The reply {@code messageId} is there to read: its e-mail was accepted, or it is in the learner's inbox. */
    void answered(SupportRequest request, Long messageId) {
        withdrawAdminNotices(request);
        // An email accepted after a manual close replaces the notice that no answer was coming.
        String obsolete = request.getStatus() == SupportRequestStatus.SOLVED ? CLOSED_TITLE : REOPENED_TITLE;
        withdrawRequesterNotice(request, obsolete);
        notifyRequester(request, repliedDraft(request), messageId);
    }

    void closedByLearner(SupportRequest request) {
        withdrawAdminNotices(request);
        withdrawRequesterNotice(request, REPLIED_TITLE);
        withdrawRequesterNotice(request, REOPENED_TITLE);
    }

    /** {@code unanswered}: the requester was still waiting for a reply. */
    void closedBySupport(SupportRequest request, boolean unanswered) {
        withdrawAdminNotices(request);
        withdrawRequesterNotice(request, REOPENED_TITLE);
        // The page promised the learner a reply and a notification. A visitor's request (often a repeat) ends quietly.
        if (unanswered) {
            notifyRequester(request, closedWithoutReplyDraft(request), null);
        }
    }

    /** Takes back an unread closure. Only correct one the learner has already read and has not followed up on. */
    void reopened(SupportRequest request) {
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

    private void notifyAdmins(SupportRequest request, Supplier<Notification> draft) {
        Long requestId = request.getId();
        notificationService.notifyActiveAdmins(draft, TARGET_TYPE + ":" + requestId, null,
                () -> requestRepository.findWithReadLockById(requestId)
                        .filter(current -> current.getStatus() == SupportRequestStatus.OPEN)
                        // A follow-up after an answer starts a fresh wait and sends its own notice.
                        .filter(current -> request.getWaitingSince().equals(current.getWaitingSince()))
                        .isPresent());
    }

    /** {@code replyId}: the answer the notice is about, null for any other notice. */
    private void notifyRequester(SupportRequest request, Notification notice, Long replyId) {
        if (request.getRequester() == null) {
            return;
        }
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
}
