package com.example.aichinese.service.support;

import static com.example.aichinese.support.ConcurrentTransactions.withAfterMethod;
import static com.example.aichinese.support.ConcurrentTransactions.withRowLock;
import static com.example.aichinese.support.LearningApiTestClient.ADMIN_EMAIL;
import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import com.example.aichinese.dto.support.CreateSupportRequest;
import com.example.aichinese.entity.enums.SupportDeliveryStatus;
import com.example.aichinese.entity.enums.SupportRequestStatus;
import com.example.aichinese.entity.enums.SupportTopic;
import com.example.aichinese.repository.SupportMessageRepository;
import com.example.aichinese.support.ApiIntegrationTest;
import com.example.aichinese.support.WithEmailDelivery;

/** Recording the outcome of a reply's e-mail takes the same locks, in the same order, as every other support write. */
@WithEmailDelivery
class SupportReplyDeliveryTests extends ApiIntegrationTest {

    @Autowired
    private SupportService supportService;

    @Autowired
    private SupportMessageRepository messageRepository;

    /** The audit entry of an accepted reply locks its author's account, which that admin's next write locks first. */
    @Test
    void anAcceptedReplyIsRecordedWhileTheSameAdminClosesTheRequest() throws Exception {
        var learner = registerLearner("reply-delivery").principal();
        var admin = principalFor(ADMIN_EMAIL);
        Long id = supportRequestId(supportService.create(learner,
                new CreateSupportRequest(SupportTopic.ACCOUNT, "A private question", "Help please", null), null).number());

        // The stored reply is read again only to record the outcome, under the locks of its author and request.
        var closed = withRowLock(jdbc, "users",
                pause -> withAfterMethod(messageRepository, "findById", pause,
                        () -> supportService.reply(admin, id, "Please try again.", null, null, null)),
                () -> supportService.solve(admin, id, null, null));

        assertThat(closed.request().status()).isEqualTo(SupportRequestStatus.SOLVED);
        assertThat(closed.messages().getLast().deliveryStatus()).isEqualTo(SupportDeliveryStatus.ACCEPTED);
    }
}
