package com.example.aichinese.repository;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;

import com.example.aichinese.entity.LevelCheckOption;

public interface LevelCheckOptionRepository extends JpaRepository<LevelCheckOption, Long> {

    List<LevelCheckOption> findByQuestionIdOrderByPositionAscIdAsc(Long questionId);
}
