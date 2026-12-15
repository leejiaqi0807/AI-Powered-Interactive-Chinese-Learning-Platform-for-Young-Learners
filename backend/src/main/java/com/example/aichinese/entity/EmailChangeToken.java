package com.example.aichinese.entity;

import com.example.aichinese.entity.base.OneTimeUserToken;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

/** A pending e-mail change: the new address takes effect when the link sent to it is opened (once, within 60 min). */
@Getter
@Setter
@Entity
@Table(name = "email_change_tokens")
public class EmailChangeToken extends OneTimeUserToken {
    @Column(name = "new_email", nullable = false, updatable = false, length = 150)
    private String newEmail;
}
