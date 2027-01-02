package com.example.aichinese.entity.enums;

import java.util.List;

/**
 * The main reason a student learns Mandarin (setup step 1), with the class theme made for it and the goals the setup
 * suggests. The names of the themes are the installed class topics ({@code DataSeeder}).
 */
public enum PlanReason {

    TRAVEL("Travel", List.of(PlanGoal.INTRODUCE_MYSELF, PlanGoal.ORDER_FOOD, PlanGoal.ASK_DIRECTIONS, PlanGoal.GET_AROUND,
            PlanGoal.GO_SHOPPING, PlanGoal.UNDERSTAND_PRICES, PlanGoal.READ_SIGNS, PlanGoal.SHORT_CHATS,
            PlanGoal.GET_HELP)),

    WORK("Work and career", List.of(PlanGoal.GREET_CUSTOMERS, PlanGoal.SMALL_TALK, PlanGoal.TALK_ABOUT_WORK, PlanGoal.WRITE_MESSAGES,
            PlanGoal.UNDERSTAND_PRICES, PlanGoal.TELL_TIME, PlanGoal.ORDER_FOOD,
            PlanGoal.TAKE_ORDERS, PlanGoal.INTERVIEW)),

    STUDY("Study or exchange", List.of(PlanGoal.INTRODUCE_MYSELF, PlanGoal.TALK_IN_CLASS, PlanGoal.READ_SIGNS, PlanGoal.WRITE_MESSAGES,
            PlanGoal.TELL_TIME, PlanGoal.SHORT_CHATS,
            PlanGoal.ENROL, PlanGoal.DORM, PlanGoal.LIBRARY)),

    EVERYDAY("Daily life", List.of(PlanGoal.INTRODUCE_MYSELF, PlanGoal.ORDER_FOOD, PlanGoal.GO_SHOPPING, PlanGoal.UNDERSTAND_PRICES,
            PlanGoal.GET_AROUND, PlanGoal.SHORT_CHATS, PlanGoal.TELL_TIME,
            PlanGoal.RENT, PlanGoal.CLINIC)),

    JUST_FOR_ME("Personal interest", List.of(PlanGoal.INTRODUCE_MYSELF, PlanGoal.SHORT_CHATS, PlanGoal.ORDER_FOOD, PlanGoal.READ_SIGNS,
            PlanGoal.ENJOY_MEDIA, PlanGoal.WRITE_MESSAGES,
            PlanGoal.DATING)),

    /** "Something else": the student says it in their own words, so no theme is made for it. */
    OTHER(null, List.of(PlanGoal.INTRODUCE_MYSELF, PlanGoal.SHORT_CHATS, PlanGoal.ORDER_FOOD, PlanGoal.GET_AROUND,
            PlanGoal.READ_SIGNS, PlanGoal.WRITE_MESSAGES,
            PlanGoal.ENROL, PlanGoal.DATING, PlanGoal.TAKE_ORDERS, PlanGoal.GET_HELP, PlanGoal.RENT, PlanGoal.CLINIC, PlanGoal.LIBRARY, PlanGoal.INTERVIEW, PlanGoal.DORM));

    private static final int DEFAULT_GOALS = 3;

    private final String classTheme;
    private final List<PlanGoal> suggestedGoals;

    PlanReason(String classTheme, List<PlanGoal> suggestedGoals) {
        this.classTheme = classTheme;
        this.suggestedGoals = suggestedGoals;
    }

    /** The class theme for this reason, or null for a reason of the student's own. */
    public String classTheme() {
        return classTheme;
    }

    /** The goals the setup offers for this reason (any goal may still be picked). */
    public List<PlanGoal> suggestedGoals() {
        return suggestedGoals;
    }

    /** The sensible default when the student picked nothing (or only "Not sure yet"). */
    public List<PlanGoal> defaultGoals() {
        return suggestedGoals.subList(0, DEFAULT_GOALS);
    }
}
