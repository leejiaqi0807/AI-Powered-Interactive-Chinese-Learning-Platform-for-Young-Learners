package com.example.aichinese.entity.enums;

/**
 * Publishing state of classes, lessons, quizzes and practice activities (FRCONT06). Non-enrolled learners see only
 * PUBLISHED content. Learners who already joined an ARCHIVED class retain read-only access to its lessons and their
 * own quiz results; archiving an individual lesson hides its content from learners while preserving their progress
 * summary.
 *
 * <p>Per-content transitions:</p>
 * <ul>
 *   <li>Classes: {@code DRAFT -> PUBLISHED -> ARCHIVED -> restore (prior status)}; draft classes are deleted rather than archived.</li>
 *   <li>Lessons: {@code DRAFT -> PUBLISHED}, {@code DRAFT/PUBLISHED -> ARCHIVED -> restore (prior status; restoring a
 *       previously published lesson is subject to the published class limit of at most 6 published lessons)};
 *       a published lesson keeps its live content while an admin edits a working copy (a DRAFT lesson revision).</li>
 *   <li>Practice sets: {@code DRAFT <-> PUBLISHED} (supports unpublish), {@code PUBLISHED -> ARCHIVED -> restore (DRAFT)}
 *       or {@code unarchive} (Undo back to status before archive); a just-restored {@code DRAFT} may also be re-archived
 *       as the Undo of Restore.</li>
 * </ul>
 */
public enum ContentStatus {

    DRAFT,

    PUBLISHED,

    ARCHIVED
}
