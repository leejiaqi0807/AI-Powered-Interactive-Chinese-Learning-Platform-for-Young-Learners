package com.example.aichinese.repository;

import com.example.aichinese.entity.StudentProfile;
import java.util.Optional;
import org.springframework.context.annotation.Primary;

@Primary
public interface FixtureStudentProfileRepository extends StudentProfileRepository {
    /** A demo persona's profile (addresses are stored in lower case). */
    Optional<StudentProfile> findByUserEmail(String email);
}
