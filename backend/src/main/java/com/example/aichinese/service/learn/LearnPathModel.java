package com.example.aichinese.service.learn;

import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

import com.example.aichinese.dto.learn.StopState;
import com.example.aichinese.dto.learn.UnitState;
import com.example.aichinese.entity.LearnLesson;
import com.example.aichinese.entity.LearnUnit;
import com.example.aichinese.entity.enums.LearnLessonKind;
import com.example.aichinese.entity.enums.PublishStatus;
import com.example.aichinese.repository.LearnLessonRepository.PathEntry;

/**
 * One student's view of the published path: which stops are done, open or locked. Stops unlock in order: a lesson,
 * review or checkpoint opens once all earlier required stops are done; a bonus chest opens with the stop after it
 * but is optional, so nothing waits for it. Level 2 therefore opens with the Level 1 checkpoint.
 *
 * <p>What counts as a lesson is the same everywhere a student (or the admin editor) sees a count: a unit's lessons and
 * its review. A bonus chest is an optional extra on the road, a checkpoint closes a level; neither is numbered or
 * counted as a lesson, so a unit whose every lesson is done reads "7 of 7" even with its chest left closed.
 *
 * <p>A unit is done when its lessons are. The level checkpoint is stored with the last unit of its level but is the
 * gate of the level, not part of that unit: it opens once every lesson of the level is done, the unit is done (and
 * earns Unit Champion) by then, and the checkpoint stays the path's next step until it is passed. When that last unit
 * is taken off the path, the level's last published unit holds its checkpoint.
 */
final class LearnPathModel {

    private final int startLevel;
    private final List<UnitNode> units;
    private final Map<Long, StopNode> stopsById = new LinkedHashMap<>();

    /** Use the same ordered snapshot for both sides of a completion, without re-reading the path. */
    LearnPathModel(List<PathEntry> entries, Long newlyCompleted, int startLevel) {
        this.startLevel = startLevel;
        List<UnitNode> nodes = new ArrayList<>();
        // A republished unit can put unfinished lessons before existing completions. Keep those
        // completions playable without letting them open new stops beyond a missing prerequisite.
        LearnLesson prerequisite = null;
        for (List<PathEntry> rows : publishedUnits(entries)) {
            LearnUnit unit = rows.getFirst().unit();
            // Each lower level is independent optional review. Required order starts again at placement.
            if (prerequisite != null && prerequisite.getUnit().getPathLevel() < startLevel
                    && !prerequisite.getUnit().getPathLevel().equals(unit.getPathLevel())) {
                prerequisite = null;
            }
            List<StopNode> stops = new ArrayList<>();
            int lessonCount = 0;
            int completedCount = 0;
            for (PathEntry entry : rows) {
                LearnLesson lesson = entry.lesson();
                if (lesson == null) {
                    continue;
                }
                boolean done = entry.completionId() != null || lesson.getId().equals(newlyCompleted);
                if (lesson.getLessonKind().countsAsLesson()) {
                    lessonCount++;
                    if (done) {
                        completedCount++;
                    }
                }
                boolean open = prerequisite == null;
                StopState state = done ? StopState.DONE : open ? StopState.AVAILABLE : StopState.LOCKED;
                StopNode stop = new StopNode(lesson, lessonCount, state, prerequisite);
                stops.add(stop);
                stopsById.put(lesson.getId(), stop);
                if (stop.required() && !done) {
                    prerequisite = lesson;
                }
            }
            nodes.add(new UnitNode(unit, stops, lessonCount, completedCount));
        }
        units = List.copyOf(nodes);
    }

    /** The only entries returned for unpublished units are their levels' checkpoints. */
    private static Collection<List<PathEntry>> publishedUnits(List<PathEntry> entries) {
        LinkedHashMap<Long, List<PathEntry>> byUnit = entries.stream().filter(LearnPathModel::published)
                .collect(Collectors.groupingBy(entry -> entry.unit().getId(), LinkedHashMap::new,
                        Collectors.toCollection(ArrayList::new)));
        for (PathEntry checkpoint : entries) {
            if (!published(checkpoint)) {
                var level = checkpoint.unit().getPathLevel();
                byUnit.reversed().values().stream()
                        .filter(rows -> rows.getFirst().unit().getPathLevel().equals(level))
                        .findFirst()
                        .ifPresent(rows -> rows.add(checkpoint));
            }
        }
        return byUnit.values();
    }

    private static boolean published(PathEntry entry) {
        return entry.unit().getPublishStatus() == PublishStatus.PUBLISHED;
    }

    List<UnitNode> units() {
        return units;
    }

    Optional<StopNode> stop(Long lessonId) {
        return Optional.ofNullable(stopsById.get(lessonId));
    }

    Optional<UnitNode> unit(Long unitId) {
        return units.stream().filter(node -> node.unit().getId().equals(unitId)).findFirst();
    }

    /** The next stop to do: the first open required stop, else the first open bonus chest. */
    Optional<StopNode> next() {
        StopNode firstBonus = null;
        for (StopNode stop : stopsById.values()) {
            if (stop.lesson().getUnit().getPathLevel() < startLevel) {
                continue;
            }
            if (stop.state() == StopState.AVAILABLE) {
                if (stop.required()) {
                    return Optional.of(stop);
                }
                if (firstBonus == null) {
                    firstBonus = stop;
                }
            }
        }
        return Optional.ofNullable(firstBonus);
    }

    /**
     * A stop on the path.
     *
     * @param position the lesson's number in its unit ("Lesson 3 of 7"); a bonus chest or a checkpoint, which are not
     *        numbered, carries the number of the lesson before it
     * @param unlockAfter the required stop that must be finished first, null for the first stop
     */
    record StopNode(LearnLesson lesson, int position, StopState state, LearnLesson unlockAfter) {

        boolean required() {
            return lesson.getLessonKind() != LearnLessonKind.BONUS;
        }

        /** A lesson or the unit review; not a bonus chest or a checkpoint. */
        boolean countsAsLesson() {
            return lesson.getLessonKind().countsAsLesson();
        }

        /** Drawn on its unit's road: every stop but the level checkpoint. */
        boolean onRoad() {
            return lesson.getLessonKind() != LearnLessonKind.CHECKPOINT;
        }
    }

    /**
     * A unit with its stops. The last unit of a level also holds
     * the level's checkpoint, which is not part of its state.
     */
    record UnitNode(LearnUnit unit, List<StopNode> stops, int lessonCount, int completedCount) {

        UnitState state() {
            if (lessonCount > 0 && completedCount == lessonCount) {
                return UnitState.DONE;
            }
            boolean started = stops.stream().anyMatch(stop -> stop.onRoad() && stop.state() != StopState.LOCKED);
            return started ? UnitState.ACTIVE : UnitState.LOCKED;
        }

        /** The stops on the unit's road, in order: its lessons, bonus chests and review. */
        List<StopNode> roadStops() {
            return stops.stream().filter(StopNode::onRoad).toList();
        }

        /** The checkpoint of the unit's level, held by its last unit: the gate to the next level. */
        Optional<StopNode> checkpoint() {
            return stops.stream().filter(stop -> !stop.onRoad()).findFirst();
        }
    }
}
