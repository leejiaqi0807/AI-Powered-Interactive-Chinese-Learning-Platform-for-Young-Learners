package com.example.aichinese.entity;

import com.example.aichinese.entity.base.PracticeActivityContent;

import jakarta.persistence.Entity;
import jakarta.persistence.Table;

@Entity
@Table(name = "drag_drop_activities")
public class DragDropActivity extends PracticeActivityContent {
}
