package com.example.aichinese.service;

public interface EmailService {

    /** Returns true when the configured transport accepted the message. */
    boolean sendEmail(String recipientEmail, String subject, String body);
}
