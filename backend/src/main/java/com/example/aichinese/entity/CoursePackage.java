package com.example.aichinese.entity;

import java.time.LocalDateTime;

import org.hibernate.annotations.Formula;

import com.example.aichinese.entity.base.PublishableContent;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

/**
 * A class: a themed course the MandarinSpark team authors in the admin portal (units hold its lessons).
 */
@Getter
@Setter
@Entity
@Table(name = "course_packages")
public class CoursePackage extends PublishableContent {

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "category_id")
    private LearningCategory category;

    @Column(name = "description", length = 2000)
    private String description;

    /** The Learn unit (1 to 12) the class works best after: a label for learners, never a lock. Null when not set. */
    @Column(name = "best_after_unit")
    private Integer bestAfterUnit;

    /** {@link #bestAfterUnit} as learners may read it: null while that unit is not on their path. */
    @Formula("(select unit.position from learn_units unit"
            + " where unit.position = best_after_unit and unit.publish_status = 'PUBLISHED')")
    private Integer openBestAfterUnit;

    /** When the class was archived; null while not archived. */
    @Column(name = "archived_at")
    private LocalDateTime archivedAt;
}
