package com.example.aichinese.entity.enums;

/** How a support request became solved. */
public enum SupportClosedBy {

    /** The learner closed their own request. */
    REQUESTER,

    SUPPORT,

    /** Auto-closed 7 days after the last support reply. */
    AUTO
}
