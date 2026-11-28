package com.example.aichinese.config.seed;

import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;

import org.springframework.context.annotation.Profile;

/** Marks beans that exist only when running the isolated demo profile (never alongside any production profile). */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@Profile("demo & !prod & !production")
@interface DemoOnly {
}
