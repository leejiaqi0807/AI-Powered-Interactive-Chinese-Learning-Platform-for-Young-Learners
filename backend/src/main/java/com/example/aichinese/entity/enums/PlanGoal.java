package com.example.aichinese.entity.enums;

import java.util.List;

/**
 * What a student wants to be able to do (setup step 2). The keywords match the goal to Learn units and lessons and
 * to classes by their titles, descriptions and themes: a goal is covered when a lesson or class in the plan matches.
 * Learn lessons are named after the language they teach, so a goal also lists the lesson that teaches its patterns
 * ("to be called" for introducing yourself, "ordering" for dining). "Not sure yet" has no keywords; the plan then uses
 * the reason's default goals.
 */
public enum PlanGoal {

    INTRODUCE_MYSELF(List.of("introduce", "name", "hello", "greet", "meet", "to be called")),

    GREET_CUSTOMERS(List.of("greet", "hello", "polite", "customer", "first words")),

    ORDER_FOOD(List.of("food", "drink", "canteen", "ordering", "menu", "eat", "café", "cafe", "restaurant",
            "hawker", "点餐", "点菜")),

    ASK_DIRECTIONS(List.of("direction", "where is", "the way", "your way", "map", "question words")),

    GET_AROUND(List.of("getting around", "get around", "transport", "lrt", "mrt", "metro", "taxi", "grab", "bus", "airport",
            "question words")),

    GO_SHOPPING(List.of("shopping", "market", "clothes", "discount", "size", "measure words")),

    UNDERSTAND_PRICES(List.of("price", "paying", "money", "number", "count")),

    READ_SIGNS(List.of("sign", "read", "character", "notice")),

    SHORT_CHATS(List.of("chat", "conversation", "small talk", "questions")),

    SMALL_TALK(List.of("small talk", "conversation", "chat", "weekend", "questions")),

    TALK_ABOUT_WORK(List.of("work", "office", "job", "company", "career", "colleague")),

    WRITE_MESSAGES(List.of("write", "writing", "message", "stroke", "tracing")),

    TALK_IN_CLASS(List.of("class", "campus", "exam", "library", "school", "study")),

    TELL_TIME(List.of("time", "date", "days of the week", "plans", "birthday", "schedule")),

    ENJOY_MEDIA(List.of("culture", "festival", "song", "music", "story", "stories", "film")),

    ENROL(List.of("registration", "入学", "报到")),
    DORM(List.of("dorm", "roommate", "宿舍")),
    LIBRARY(List.of("library", "borrow", "续借")),
    DATING(List.of("first date", "约会")),
    TAKE_ORDERS(List.of("taking orders", "餐厅服务")),
    INTERVIEW(List.of("interview", "面试")),
    RENT(List.of("renting", "租房")),
    CLINIC(List.of("clinic", "诊所")),
    GET_HELP(List.of("travel disruptions", "出行求助")),
    NOT_SURE(List.of());

    private final List<String> keywords;

    PlanGoal(List<String> keywords) {
        this.keywords = keywords;
    }

    public List<String> keywords() {
        return keywords;
    }
}
