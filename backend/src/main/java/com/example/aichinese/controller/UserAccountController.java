package com.example.aichinese.controller;

import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.account.AccountSettingsResponse;
import com.example.aichinese.dto.account.DeleteAccountRequest;
import com.example.aichinese.dto.account.EmailChangeResponse;
import com.example.aichinese.dto.account.EmailConfirmationResponse;
import com.example.aichinese.dto.account.NavCountsResponse;
import com.example.aichinese.dto.account.NotificationPreferencesDto;
import com.example.aichinese.dto.auth.AuthResponse;
import com.example.aichinese.dto.auth.AuthSessionResponse;
import com.example.aichinese.dto.auth.ChangePasswordRequest;
import com.example.aichinese.dto.auth.CurrentUserResponse;
import com.example.aichinese.dto.auth.EmailChangeRequest;
import com.example.aichinese.dto.auth.SessionResponse;
import com.example.aichinese.dto.auth.UpdateProfileRequest;
import com.example.aichinese.security.ClientIpResolver;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.AccountDeletionService;
import com.example.aichinese.service.account.AccountEmailService;
import com.example.aichinese.service.account.AccountService;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.account.EmailConfirmationService;
import com.example.aichinese.service.navigation.NavCountService;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

import lombok.RequiredArgsConstructor;

/**
 * The Account page for every signed-in role: profile, e-mail change (with "Resend link" and "Cancel change" while it
 * waits), e-mail notification preferences, password change and account deletion (FRAUTH07, FRAUTH08); "Send the link
 * again" for a new account's e-mail confirmation; and the signed-in user's sidebar badge counts.
 */
@RestController
@RequestMapping("/api/v1/users/me")
@RequiredArgsConstructor
public class UserAccountController {

    private final AuthService authService;
    private final AccountService accountService;
    private final AccountEmailService accountEmailService;
    private final EmailConfirmationService emailConfirmationService;
    private final AccountDeletionService accountDeletionService;
    private final NavCountService navCountService;
    private final ClientIpResolver clientIpResolver;
    private final RefreshCookieWriter refreshCookies;

    @GetMapping("/account")
    public ApiResponse<AccountSettingsResponse> getAccount(@AuthenticationPrincipal SecurityUserDetails currentUser) {
        return ApiResponse.success("Account settings retrieved successfully.", accountService.settings(currentUser));
    }

    /** Account › This device: when this browser signed in ("signed in since 12 May"). */
    @GetMapping("/session")
    public ApiResponse<SessionResponse> session(@AuthenticationPrincipal SecurityUserDetails currentUser) {
        return ApiResponse.success("Session retrieved successfully.", authService.currentSession(currentUser));
    }

    @PutMapping("/profile")
    public ApiResponse<CurrentUserResponse> updateProfile(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @Valid @RequestBody UpdateProfileRequest request) {
        return ApiResponse.success("Profile updated successfully.", authService.updateProfile(currentUser, request));
    }

    @PutMapping("/notification-preferences")
    public ApiResponse<NotificationPreferencesDto> updateNotificationPreferences(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @Valid @RequestBody NotificationPreferencesDto request) {
        return ApiResponse.success(
                "Notification preferences saved.",
                accountService.updatePreferences(currentUser, request));
    }

    /** Sends a confirmation link to the new address; the e-mail changes when that link is opened. */
    @PostMapping("/email-change")
    public ApiResponse<EmailChangeResponse> requestEmailChange(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @Valid @RequestBody EmailChangeRequest request,
            @RequestParam(required = false) Long expectedChangeId,
            HttpServletRequest httpRequest) {
        return ApiResponse.success(
                "Confirmation link requested.",
                accountEmailService.requestChange(
                        currentUser, request.newEmail(), request.currentPassword(), clientIpResolver.resolve(httpRequest),
                        expectedChangeId));
    }

    /** "Resend link": a new link to the address that waits for confirmation; the link sent before stops working. */
    @PostMapping("/email-change/resend")
    public ApiResponse<EmailChangeResponse> resendEmailChangeLink(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @RequestParam(required = false) Long expectedChangeId,
            HttpServletRequest httpRequest) {
        return ApiResponse.success(
                "New confirmation link requested.",
                accountEmailService.resendLink(currentUser, clientIpResolver.resolve(httpRequest), expectedChangeId));
    }

    /** "Cancel change": the waiting e-mail change ends and its link stops working. */
    @DeleteMapping("/email-change")
    public ApiResponse<Void> cancelEmailChange(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @RequestParam(required = false) Long expectedChangeId) {
        accountEmailService.cancel(currentUser, expectedChangeId);
        return ApiResponse.success("Email change cancelled.", null);
    }

    @PostMapping("/email-confirmation")
    public ApiResponse<EmailConfirmationResponse> resendEmailConfirmation(
            @AuthenticationPrincipal SecurityUserDetails currentUser) {
        var status = emailConfirmationService.resend(currentUser);
        return ApiResponse.success(status.deliveryAvailable() ? "Confirmation email requested." : "Email delivery is unavailable.", status);
    }

    @PostMapping("/password")
    public ResponseEntity<ApiResponse<AuthResponse>> changePassword(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @Valid @RequestBody ChangePasswordRequest request,
            HttpServletRequest httpRequest) {
        AuthSessionResponse session = authService.changePassword(
                currentUser,
                request,
                clientIpResolver.resolve(httpRequest));
        return refreshCookies.sessionResponse(
                httpRequest,
                "Password changed successfully. Other sessions have been signed out.",
                session);
    }

    /** Deletes the signed-in learner's account and signs it out (the refresh cookie is cleared). */
    @PostMapping("/delete")
    public ResponseEntity<ApiResponse<Void>> deleteAccount(
            @AuthenticationPrincipal SecurityUserDetails currentUser,
            @Valid @RequestBody DeleteAccountRequest request,
            HttpServletRequest httpRequest) {
        accountDeletionService.delete(currentUser, request.confirmEmail());
        return refreshCookies.clearedCookieResponse(httpRequest, "Account deleted.");
    }

    /** Sidebar badge counts: a learner's mistakes to review, an admin's AI reports and open support requests. */
    @GetMapping("/nav-counts")
    public ApiResponse<NavCountsResponse> navCounts(@AuthenticationPrincipal SecurityUserDetails currentUser) {
        return ApiResponse.success("Navigation counts retrieved successfully.", navCountService.countsFor(currentUser));
    }
}
