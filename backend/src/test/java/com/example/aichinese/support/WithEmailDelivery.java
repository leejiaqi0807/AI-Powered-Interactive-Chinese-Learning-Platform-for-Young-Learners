package com.example.aichinese.support;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;

/** Exercises the enabled mail workflow without opening an SMTP connection. */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@TestPropertySource(properties = {"app.email.enabled=true", "spring.mail.host=localhost",
        "spring.mail.properties[mail.smtp.auth]=false"})
@MockitoBean(types = JavaMailSender.class)
public @interface WithEmailDelivery {
}
