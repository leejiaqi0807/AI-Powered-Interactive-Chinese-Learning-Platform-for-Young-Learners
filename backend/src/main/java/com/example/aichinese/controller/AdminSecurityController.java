package com.example.aichinese.controller;

import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.auth.MaxUtf8Bytes;
import com.example.aichinese.security.ClientIpResolver;
import com.example.aichinese.security.PublicAuthRequestLimiter;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.AdminFactors;
import com.example.aichinese.service.account.AdminSessions;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.service.account.RefreshTokenService;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;

@RestController
@RequestMapping("/api/v1")
@RequiredArgsConstructor
public class AdminSecurityController {
    private final AdminFactors factors;
    private final AdminSessions sessions;
    private final AuthService auth;
    private final CurrentAccount accounts;
    private final RefreshTokenService refresh;
    private final PublicAuthRequestLimiter limiter;
    private final ClientIpResolver clients;

    public record Challenge(@NotBlank @MaxUtf8Bytes String password, @NotBlank @Size(max=6) String otp) {
        @Override public String toString() { return "Challenge[redacted]"; }
    }
    public record Revoke(@NotBlank @Size(min=64, max=64) String ref) {}

    @PostMapping("/auth/admin-recovery")
    public ApiResponse<AdminFactors.Kit> recovery(@Valid @RequestBody AdminFactors.Proof proof, HttpServletRequest request) {
        String ip = clients.resolve(request);
        limiter.checkLoginAllowed(ip);
        return ApiResponse.success("Verification processed.", factors.recover(proof, ip));
    }

    @GetMapping("/admin/security")
    public ApiResponse<AdminSessions.Overview> security(@AuthenticationPrincipal SecurityUserDetails principal) {
        return ApiResponse.success("Security status.", sessions.overview(principal));
    }

    @PostMapping("/admin/security/verify")
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public ApiResponse<Void> verify(@AuthenticationPrincipal SecurityUserDetails principal,
                                    @Valid @RequestBody Challenge proof, HttpServletRequest request) {
        String ip = clients.resolve(request);
        limiter.checkLoginAllowed(ip);
        var actor = auth.requireCurrentPassword(principal, proof.password(), ip);
        factors.verify(actor, proof.otp());
        sessions.elevate(principal);
        factors.event(actor, "ADMIN_STEP_UP");
        return ApiResponse.success("Identity verified.", null);
    }

    @PostMapping("/admin/security/revoke")
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public ApiResponse<Void> revoke(@AuthenticationPrincipal SecurityUserDetails principal,
                                    @Valid @RequestBody Revoke target) {
        var actor = accounts.lock(principal);
        String family = sessions.remoteFamily(principal, target.ref());
        if (refresh.endSession(actor, family) > 0) factors.event(actor, "ADMIN_SESSION_REVOKED");
        return ApiResponse.success("Session ended.", null);
    }
}
