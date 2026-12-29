package com.example.aichinese.exception;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** The public destination of a locked lesson. No lesson material is exposed before enrolment. */
public final class ClassJoinRequiredException extends ResponseStatusException {

    public record Destination(long classId, long lessonId) {}

    private final Destination destination;

    public ClassJoinRequiredException(long classId, long lessonId) {
        super(HttpStatus.CONFLICT, "Join this class to open its lessons.");
        destination = new Destination(classId, lessonId);
    }

    public Destination destination() {
        return destination;
    }
}
