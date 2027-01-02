package com.example.aichinese.service.plan;

import com.example.aichinese.entity.enums.PlanGoal;
import com.example.aichinese.repository.CoursePackageRepository.PlanClass;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.regex.Pattern;

/** Match a concrete intention before asking the advisor. Roles disambiguate the same venue. */
final class TaskMatch {
    private TaskMatch() {}

    private record Task(PlanGoal goal, Pattern request, Pattern course, Pattern related) {}

    private static Task task(PlanGoal goal, String request, String course, String related) {
        return new Task(goal, Pattern.compile(request), Pattern.compile(course), Pattern.compile(related));
    }

    private static final List<Task> TASKS = List.of(
        task(PlanGoal.GET_HELP, "走散|出行求助|get help|lost ticket|minta bantuan", "travel disruptions|出行求助", "help"),
        task(PlanGoal.TAKE_ORDERS, "替客人|帮客人|服务员|餐厅工作|接单|waiter|waitress|take (?:an? |customer )?orders?|pelayan",
                "taking orders|take orders|restaurant service|接单|餐厅服务", "customer|work|dining"),
        task(PlanGoal.ORDER_FOOD, "点餐|点菜|外卖|吃饭|order (?:a |some )?(?:meal|drink|food)|makan|pesan makanan",
                "ordering|dining|点餐|点菜|order food|order a meal", "menu|canteen|café|restaurant|food stall"),
        task(PlanGoal.ENROL, "上大学|入学|报到|新生|留学|university|college|enrol|orientation|matriculat|pendaftaran|universiti",
                "报到|入学|university registration|orientation|enrolment", "campus|classroom|student"),
        task(PlanGoal.DATING, "约会|相亲|约.{0,6}咖啡|dating|romantic|on a date|ask .*out|temu janji|janji temu",
                "约会|dating|first date|asking someone out", "weekend|invitation|friends"),
        task(PlanGoal.LIBRARY, "图书馆|借书|还书|续借|library|borrow a book|perpustakaan", "图书馆|借书|library|renew a book", "classroom|campus"),
        task(PlanGoal.DORM, "宿舍|室友|dorm|roommate|asrama", "宿舍|室友|roommate|dorm", "campus|classroom"),
        task(PlanGoal.INTERVIEW, "面试|interview|temu duga", "面试|interview", "work|career"),
        task(PlanGoal.CLINIC, "看病|医院|挂号|clinic|doctor|hospital|klinik", "看病|挂号|clinic|doctor|hospital", "appointment"),
        task(PlanGoal.RENT, "租房|找房|rent an apartment|renting|sewa rumah", "租房|renting|apartment", "home|roommate"),
        task(PlanGoal.ASK_DIRECTIONS, "问路|方向|directions|tanya arah", "问路|directions|finding your way", "getting around|taxi"),
        task(PlanGoal.GET_AROUND, "机场|打车|airport|taxi|transport|lapangan terbang", "airport|taxi|机场|transport", "getting around"),
        task(PlanGoal.TALK_IN_CLASS, "上课|课堂|上学|classroom|in class|bilik darjah", "classroom|课堂", "campus|school"),
        task(PlanGoal.GO_SHOPPING, "购物|买东西|shopping|membeli.belah", "shopping|购物", "market|mall"),
        task(PlanGoal.GREET_CUSTOMERS, "接待顾客|greet customers|layan pelanggan", "customer|restaurant service|at work", "work"),
        task(PlanGoal.TALK_ABOUT_WORK, "上班|入职|职场|office|first day at work|tempat kerja", "入职|at work|office", "customer|career"),
        task(PlanGoal.INTRODUCE_MYSELF, "自我介绍|introduce myself|perkenalkan diri", "first meetings|introducing yourself|自我介绍", "greeting"),
        task(PlanGoal.WRITE_MESSAGES, "发信息|发消息|短信|texting|messages|mesej", "消息|messages|texting", "writing"),
        task(PlanGoal.UNDERSTAND_PRICES, "价格|价钱|price|harga", "价格|prices|shopping|市场", "money|paying"),
        task(PlanGoal.READ_SIGNS, "标志|路牌|signs|papan tanda", "signs|标志|路牌", "notice|airport"),
        task(PlanGoal.TELL_TIME, "几点|报时|tell time|tell the time|pukul berapa", "时间|time and|timetable|telling time", "schedule"),
        task(PlanGoal.ENJOY_MEDIA, "电影|媒体|歌曲|movies|media|film|lagu", "film|电影|media|music", "culture"),
        task(PlanGoal.SHORT_CHATS, "聊天|chatting|berbual", "short chats|聊天|conversation", "friends|weekend"),
        task(PlanGoal.SMALL_TALK, "闲聊|small talk|sembang", "闲聊|small talk", "friends|weekend")
    );

    static int priority(PlanComposer.Goal goal, PlanClass option) {
        String text = normalize(goal.reasonText()) + " " + normalize(goal.ownWords());
        String title = normalize(option.title());
        String summary = title + " " + normalize(option.description());
        int best = 0;
        boolean serving = goal.picks().contains(PlanGoal.TAKE_ORDERS) || TASKS.stream()
                .anyMatch(task -> task.goal == PlanGoal.TAKE_ORDERS && task.request.matcher(text).find());
        for (Task task : TASKS) {
            if (serving && task.goal == PlanGoal.ORDER_FOOD) continue;
            boolean free = task.request.matcher(text).find();
            boolean selected = task.goal != null && goal.picks().contains(task.goal);
            if (!free && !selected) continue;
            int quality = task.course.matcher(title).find() ? 3
                    : task.course.matcher(summary).find() ? 2 : task.related.matcher(summary).find() ? 1 : 0;
            if (!free && quality < 3) continue;
            if (quality > 0) best = Math.max(best, quality + (free && quality == 3 ? 4 : 0));
        }
        return best;
    }

    private static String normalize(String value) {
        return value == null ? "" : Normalizer.normalize(value, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
    }
}
