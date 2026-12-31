package com.example.aichinese.config;

import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.AdminSessions;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;

@Component
@RequiredArgsConstructor
public class AdminSessionGuard implements WebMvcConfigurer, HandlerInterceptor {
    private final AdminSessions sessions;

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/v1/**");
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof SecurityUserDetails actor)
                || !actor.hasRole(RoleName.ADMIN)) return true;
        // Use the resolved MVC mapping, never user-supplied path text, query string or request headers.
        String route = String.valueOf(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
        if (SecurityConfig.PUBLIC_POST_ENDPOINTS.contains(route) || route.startsWith("/api/v1/public/")
                || route.equals("/api/v1/auth/logout")) return true;
        boolean read = "GET".equals(request.getMethod()) || "HEAD".equals(request.getMethod());
        boolean sensitive = (route.startsWith("/api/v1/admin/") && (!read || route.endsWith("/export"))
                && !route.equals("/api/v1/admin/security/verify"))
                || route.startsWith("/api/v1/users/me/email-change") || route.equals("/api/v1/users/me/password")
                || route.equals("/api/v1/users/me/privacy/export");
        boolean activity = !read || (route.startsWith("/api/v1/admin/") && !route.endsWith("/overview"));
        sessions.check(actor.getUserId(), actor.getSessionId(), activity, sensitive);
        return true;
    }
}
