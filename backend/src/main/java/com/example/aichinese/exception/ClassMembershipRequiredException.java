package com.example.aichinese.exception;

import java.util.List;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Public class and lesson identifiers a learner can use to review and join a locked lesson. */
public final class ClassMembershipRequiredException extends ResponseStatusException {

    public record Destination(Long lessonId, List<Long> classIds) {
    }

    private final Destination destination;

    public ClassMembershipRequiredException(Long lessonId, List<Long> classIds) {
        super(HttpStatus.CONFLICT, "Join this class to open its lessons.");
        this.destination = new Destination(lessonId, List.copyOf(classIds));
    }

    public Destination destination() {
        return destination;
    }
}
