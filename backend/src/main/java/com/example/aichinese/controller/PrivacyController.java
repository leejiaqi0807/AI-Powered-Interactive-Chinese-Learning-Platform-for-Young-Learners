package com.example.aichinese.controller;

import com.example.aichinese.dto.ApiResponse;
import com.example.aichinese.dto.auth.MaxUtf8Bytes;
import com.example.aichinese.security.ClientIpResolver;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.PersonalDataExport;
import com.example.aichinese.service.account.PrivacyLedger;
import com.example.aichinese.util.LanguageCodes;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/v1/users/me/privacy")
@RequiredArgsConstructor
public class PrivacyController {
    private final PrivacyLedger ledger;
    private final PersonalDataExport exporter;
    private final ClientIpResolver clientIp;

    public record Choice(@Positive long owner, @NotNull Boolean allowed,
                         @NotBlank @Size(max=40) String version,
                         @NotBlank @Pattern(regexp=LanguageCodes.SUPPORTED_PATTERN) String language) {}
    public record Proof(@NotBlank @MaxUtf8Bytes String password) {
        @Override public String toString() { return "Proof[redacted]"; }
    }

    @GetMapping
    public ApiResponse<PrivacyLedger.Settings> get(@AuthenticationPrincipal SecurityUserDetails self) {
        return ApiResponse.success("Privacy choices", ledger.get(self));
    }

    @PutMapping("/{purpose}")
    public ApiResponse<PrivacyLedger.Settings> change(@AuthenticationPrincipal SecurityUserDetails self,
            @PathVariable PrivacyLedger.Purpose purpose, @Valid @RequestBody Choice choice) {
        return ApiResponse.success("Privacy choices", ledger.change(self, choice.owner(), purpose,
                choice.allowed(), choice.version(), choice.language()));
    }

    @PostMapping("/export")
    public ResponseEntity<?> download(@AuthenticationPrincipal SecurityUserDetails self,
            @Valid @RequestBody Proof proof, HttpServletRequest request) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ApiResponse.success(
                "Personal data", exporter.download(self, proof.password(), clientIp.resolve(request))));
    }
}
