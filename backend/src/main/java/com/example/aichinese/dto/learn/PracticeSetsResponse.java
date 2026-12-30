package com.example.aichinese.dto.learn;

import java.util.List;

/**
 * The published sets of one Practice type in the order they are suggested to the student, with whether the student has
 * done each (every item right once) or has started it (finished a run that was not all right yet).
 */
public record PracticeSetsResponse(List<Summary> sets) {

    public record Summary(
            Long id,
            String title,
            Integer hskLevel,
            int itemCount,
            int xpReward,
            boolean done,
            boolean started) {
    }
}
