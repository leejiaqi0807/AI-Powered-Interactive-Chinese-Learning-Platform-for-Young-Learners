package com.example.aichinese.entity;

import com.example.aichinese.entity.base.OneTimeUserToken;

import jakarta.persistence.Entity;
import jakarta.persistence.Table;

@Entity
@Table(name = "password_reset_tokens")
public class PasswordResetToken extends OneTimeUserToken {
}
