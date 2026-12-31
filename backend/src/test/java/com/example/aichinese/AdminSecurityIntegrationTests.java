package com.example.aichinese;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.apache.commons.codec.binary.Base32;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.RequestBuilder;

import com.example.aichinese.entity.enums.RoleName;
import com.example.aichinese.service.SecureTokens;
import com.example.aichinese.service.account.AuthService;
import com.example.aichinese.support.ApiIntegrationTest;
import tools.jackson.databind.JsonNode;

/** Random disposable identities only. Never print a response, request, OTP, setup kit or cookie in a failure. */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE, printOnlyOnFailure = false)
@Import(AdminSecurityIntegrationTests.Time.class)
@DirtiesContext
class AdminSecurityIntegrationTests extends ApiIntegrationTest {
    private static final String LOGIN = "/api/v1/auth/login";
    private static final String RECOVER = "/api/v1/auth/admin-recovery";
    private static final String SECURITY = "/api/v1/admin/security";
    private static final AtomicLong STEP = new AtomicLong();
    @TempDir static Path directory;
    @Autowired AuthService auth;
    @Autowired com.example.aichinese.service.ExpiredRecordCleanup cleanup;
    private String email;
    private String password;
    private String permit;
    private long id;
    private JsonNode kit;

    @TestConfiguration
    static class Time {
        @Bean Clock factorClock() {
            return new Clock() {
                public Instant instant() { return Instant.ofEpochSecond(STEP.get()*30); }
                public ZoneId getZone() { return ZoneOffset.UTC; }
                public Clock withZone(ZoneId zone) { return Clock.fixed(instant(), zone); }
            };
        }
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        registry.add("app.admin.directory", () -> directory.toString());
    }

    @BeforeEach
    void fixture() throws Exception {
        STEP.set(Instant.now().getEpochSecond()/30);
        email = UUID.randomUUID() + "@example.invalid";
        password = SecureTokens.newRawToken();
        permit = SecureTokens.newRawToken();
        var user = auth.createAccount("QA", email, password, "en", RoleName.ADMIN);
        id = user.getId();
        jdbc.update("update users set email_verified_at=now() where id=?", id);
        Files.writeString(directory.resolve("factor.key"), Base64.getEncoder().encodeToString(
                Base64.getUrlDecoder().decode(SecureTokens.newRawToken())));
        Files.writeString(directory.resolve(id + ".permit"), user.getSessionVersion() + " "
                + (Instant.now().getEpochSecond()+600) + " " + SecureTokens.sha256Hex(permit));
    }

    private MvcResult expect(RequestBuilder request, int status) throws Exception {
        var response = mockMvc.perform(request).andReturn();
        assertEquals(status, response.getResponse().getStatus());
        if (status >= 400) assertNull(response.getResponse().getHeader("Set-Cookie"));
        return response;
    }

    private JsonNode data(RequestBuilder request) throws Exception {
        var response = expect(request, 200).getResponse();
        assertTrue(response.getHeader("Cache-Control").contains("no-store"));
        return objectMapper.readTree(response.getContentAsByteArray()).get("data");
    }

    private RequestBuilder begin(String ticket) throws Exception {
        return api.jsonPost(RECOVER, null, Map.of("action","SETUP","email",email,"password",password,"permit",ticket));
    }

    private String code(int i) { return kit.get("recoveryCodes").get(i).stringValue(); }

    private String otp() throws Exception {
        var mac = Mac.getInstance("HmacSHA1");
        byte[] seed = Base32.builder().get().decode(kit.get("manualKey").stringValue());
        mac.init(new SecretKeySpec(seed, "HmacSHA1"));
        byte[] hash = mac.doFinal(ByteBuffer.allocate(8).putLong(STEP.get()).array());
        int n = ByteBuffer.wrap(hash, hash[19]&15, 4).getInt() & Integer.MAX_VALUE;
        return String.format(Locale.ROOT, "%06d", n % 1_000_000);
    }

    private RequestBuilder finish(String code) throws Exception {
        return api.jsonPost(RECOVER, null, Map.of("action","FINISH","enrollmentToken",kit.get("enrollmentToken").stringValue(),
                "otp",otp(),"recoveryCode",code));
    }

    private void enroll() throws Exception {
        kit = data(begin(permit));
        expect(finish(code(0)),200);
    }

    private RequestBuilder login(String proof) throws Exception {
        return api.jsonPost(LOGIN,null,Map.of("email",email,"password",password,"otp",proof));
    }

    private String nextLogin() throws Exception {
        STEP.incrementAndGet();
        return data(login(otp())).get("token").stringValue();
    }

    private void elevate(String token) throws Exception {
        STEP.incrementAndGet();
        expect(api.jsonPost(SECURITY+"/verify",token,Map.of("password",password,"otp",otp())),200);
    }

    private RequestBuilder rescue(String value) throws Exception {
        return api.jsonPost(RECOVER,null,Map.of("action","RESCUE","email",email,"password",password,"recoveryCode",value));
    }

    @Test void twoProofsBeforeActivationNoReplayNoSecretsInStatus() throws Exception {
        String before = data(login("")).get("token").stringValue();
        expect(begin(SecureTokens.newRawToken()),403);
        kit = data(begin(permit));
        assertEquals(10,kit.get("recoveryCodes").size());
        expect(finish(code(1)),403);
        expect(api.authGet(SECURITY,before),200);
        expect(finish(code(0)),200);
        expect(finish(code(0)),403);
        expect(api.authGet(SECURITY,before),401);
        expect(login(""),412);
        expect(login(otp()),403);
        String token = nextLogin();
        var status = data(api.authGet(SECURITY,token));
        assertEquals(9,status.get("remaining").asInt());
        assertTrue(status.get("enrolled").asBoolean());
        assertFalse(status.toString().contains(code(1)));
        assertFalse(status.toString().contains(kit.get("manualKey").stringValue()));
        assertEquals(48,jdbc.queryForObject("select length(sealed_seed) from admin_factors where user_id=?",Integer.class,id));
        assertEquals(1,jdbc.queryForObject("select count(*) from audit_logs where target_id=? and action_type='ADMIN_FACTOR_ACTIVATED'",Integer.class,id));
        expect(rescue(code(0)),403);
        expect(begin(permit),403);
    }

    @Test void remoteLogoutStepUpTimeoutAndSuspiciousSession() throws Exception {
        enroll();
        String mobile = nextLogin();
        String desktop = nextLogin();
        var status = data(api.authGet(SECURITY,desktop));
        assertEquals(2,status.get("sessions").size());
        String other = null;
        for (var device : status.get("sessions")) {
            if (!device.get("current").asBoolean()) other=device.get("ref").stringValue();
        }
        assertNotNull(other);
        var body=Map.of("ref",other);
        expect(api.jsonPost(SECURITY+"/revoke",desktop,body),428);
        expect(api.authGet("/api/v1/admin/audit-logs/export",desktop),428);
        expect(api.jsonPost("/api/v1/users/me/password",desktop,Map.of()),428);
        elevate(desktop);
        expect(api.jsonPost(SECURITY+"/revoke",desktop,body),200);
        expect(api.authGet(SECURITY,mobile),401);
        expect(api.authGet(SECURITY,desktop),200);
        jdbc.update("update admin_sessions set verified_until=now()-interval 1 minute where user_id=?",id);
        expect(api.jsonPost("/api/v1/admin/admin-invites",desktop,Map.of()),428);
        expect(api.authGet(SECURITY,desktop).header("User-Agent","Firefox/Browser"),401);
        expect(api.authGet(SECURITY,desktop),401);
        String idle=nextLogin();
        jdbc.update("update admin_sessions set seen_at=now()-interval 31 minute where user_id=?",id);
        expect(api.authGet(SECURITY,idle),401);
        String next=nextLogin();
        jdbc.update("update admin_sessions set started_at=now()-interval 13 hour where user_id=?",id);
        expect(api.authGet(SECURITY,next),401);
    }

    @Test void lostDeviceOneUseEvenConcurrentlyOldSessionAndCodesRetired() throws Exception {
        enroll();
        String old=nextLogin();
        String previous=code(3);
        String ticket=code(1);
        try(var executor=Executors.newFixedThreadPool(2)){
            var a=executor.submit(()->mockMvc.perform(rescue(ticket)).andReturn().getResponse());
            var b=executor.submit(()->mockMvc.perform(rescue(ticket)).andReturn().getResponse());
            var first=a.get();
            var second=b.get();
            assertEquals(603,first.getStatus()+second.getStatus());
            var result=first.getStatus()==200?first:second;
            kit=objectMapper.readTree(result.getContentAsByteArray()).get("data");
        }
        expect(api.authGet(SECURITY,old),200);
        expect(finish(code(0)),200);
        expect(api.authGet(SECURITY,old),401);
        expect(rescue(previous),403);
        assertNotNull(nextLogin());
    }

    @Test void noMailboxResetNeedsAuthenticatorAndUnusedCode() throws Exception {
        enroll();
        String old=nextLogin();
        String next=SecureTokens.newRawToken();
        STEP.incrementAndGet();
        Map<String,String> body=Map.of("action","PASSWORD","email",email,"password",next,
                "confirmPassword",next,"otp",otp(),"recoveryCode",code(1));
        expect(api.jsonPost(RECOVER,null,body),200);
        expect(api.jsonPost(RECOVER,null,body),403);
        expect(api.authGet(SECURITY,old),401);
        expect(login(""),401);
        password=next;
        expect(login(""),412);
        assertEquals(8,data(api.authGet(SECURITY,nextLogin())).get("remaining").asInt());
    }

    @Test void expiredOrAbortedReplacementAndLostServerKeyFailClosed() throws Exception {
        enroll();
        STEP.incrementAndGet();
        var change=data(api.jsonPost(RECOVER,null,Map.of("action","REPLACE","email",email,"password",password,"otp",otp())));
        JsonNode saved=kit;
        kit=change;
        jdbc.update("update admin_enrollments set expires_at=now()-interval 1 minute where user_id=?",id);
        expect(finish(code(0)),403);
        kit=saved;
        assertNotNull(nextLogin());
        jdbc.update("update admin_recovery_codes set expires_at=now()-interval 1 minute where user_id=?",id);
        expect(rescue(code(2)),403);
        cleanup.run();
        assertEquals(0,jdbc.queryForObject("select count(*) from admin_enrollments where user_id=?",Integer.class,id));
        assertEquals(0,jdbc.queryForObject("select count(*) from admin_recovery_codes where user_id=?",Integer.class,id));
        Files.delete(directory.resolve("factor.key"));
        STEP.incrementAndGet();
        expect(login(otp()),503);
    }

    @Test void persistentFactorThrottleSurvivesRollbackAndExpires() throws Exception {
        enroll();
        for(int i=0;i<5;i++) expect(login("invalid".substring(0,6)),403);
        STEP.incrementAndGet();
        expect(login(otp()),429);
        assertEquals(1,jdbc.queryForObject("select count(*) from audit_logs where target_id=? and action_type='ADMIN_PROOF_LOCKED'",Integer.class,id));
        jdbc.update("update admin_proof_limits set until_at=now()-interval 1 minute where user_id=?",id);
        assertNotNull(nextLogin());
    }

    @Test void inactiveAndStudentAccountsCannotUseRecoveryOrPrivilegedRoutes() throws Exception {
        enroll();
        String token=nextLogin();
        jdbc.update("update users set active=0 where id=?",id);
        expect(rescue(code(1)),403);
        expect(api.authGet(SECURITY,token),401);
        String student=api.registerStudent(UUID.randomUUID()+"@example.invalid");
        expect(api.authGet(SECURITY,student),403);
        expect(api.jsonPost(SECURITY+"/verify",student,Map.of()),403);
        expect(api.jsonPost(SECURITY+"/revoke",student,Map.of()),403);
    }

    @Test void emailLinkAloneCannotResetAnEnrolledAccount() throws Exception {
        enroll();
        String old=nextLogin();
        String link=SecureTokens.newHexToken();
        jdbc.update("insert into password_reset_tokens(user_id,token_hash,created_at,updated_at,expires_at) "
                + "values(?,?,now(),now(),now()+interval 1 hour)",id,SecureTokens.sha256Hex(link));
        String next=SecureTokens.newRawToken();
        String path="/api/v1/auth/reset-password";
        var body=new java.util.HashMap<>(Map.of("token",link,"password",next,"confirmPassword",next));
        expect(api.jsonPost(path,null,body),412);
        expect(api.authGet(SECURITY,old),200);
        STEP.incrementAndGet();
        body.put("otp",otp());
        expect(api.jsonPost(path,null,body),200);
        expect(api.jsonPost(path,null,body),400);
        expect(api.authGet(SECURITY,old),401);
        password=next;
        expect(login(""),412);
        assertNotNull(nextLogin());
    }

    @Test void legacyAdminCannotDeactivateProtectedOperatorOrUseTheirSessions() throws Exception {
        enroll();
        String owner=nextLogin();
        String legacy=api.adminToken();
        String path="/api/v1/admin/users/"+id+"/deactivate";
        var reason=Map.of("reason","Test access continuity");
        expect(api.jsonPost(path,legacy,reason),400);
        expect(api.jsonPost(path,owner,reason),428);
        elevate(owner);
        expect(api.jsonPost(path,owner,reason),400);
        String ref=data(api.authGet(SECURITY,owner)).get("sessions").get(0).get("ref").stringValue();
        expect(api.jsonPost(SECURITY+"/revoke",legacy,Map.of("ref",ref)),404);
        expect(api.jsonPost(SECURITY+"/revoke",owner,Map.of("ref",ref)),404);
        expect(api.authGet(SECURITY,owner),200);
    }

    @Test void expiredPermitRoleAndVersionAreRecheckedBeforeCommit() throws Exception {
        Path file=directory.resolve(id+".permit");
        String contents=Files.readString(file);
        Files.writeString(file,"0 1 "+SecureTokens.sha256Hex(permit));
        expect(begin(permit),403);
        Files.writeString(file,contents);
        kit=data(begin(permit));
        jdbc.update("update users set session_version=session_version+1 where id=?",id);
        expect(finish(code(0)),403);
        expect(begin(permit),403);
        assertEquals(0,jdbc.queryForObject("select count(*) from admin_factors where user_id=?",Integer.class,id));
    }

    @Test void stepUpPasswordChangeTransfersOnlyOneVerifiedSignIn() throws Exception {
        enroll();
        String old=nextLogin();
        String active=nextLogin();
        String path="/api/v1/users/me/password";
        String replacement=SecureTokens.newRawToken();
        var body=Map.of("currentPassword",password,"newPassword",replacement,"confirmPassword",replacement);
        expect(api.jsonPost(path,active,body),428);
        elevate(active);
        String issued=data(api.jsonPost(path,active,body)).get("token").stringValue();
        expect(api.authGet(SECURITY,old),401);
        expect(api.authGet(SECURITY,active),401);
        expect(api.authGet(SECURITY,issued),200);
        expect(api.jsonPost("/api/v1/users/me/email-change",issued,Map.of()),428);
        expect(api.jsonPost("/api/v1/users/me/privacy/export",issued,Map.of()),428);
    }
}
