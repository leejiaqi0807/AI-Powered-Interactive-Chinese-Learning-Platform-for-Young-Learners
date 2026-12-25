package com.example.aichinese.service;

import static org.springframework.http.HttpStatus.NOT_FOUND;

import java.text.Normalizer;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import org.springframework.data.util.Lazy;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.dto.ai.XiaomeiResponses;
import com.example.aichinese.entity.User;
import com.example.aichinese.entity.XiaomeiMemoryNote;
import com.example.aichinese.entity.enums.PlanReason;
import com.example.aichinese.repository.LearningPlanRepository;
import com.example.aichinese.repository.LearningPlanRepository.XiaomeiPlanGoal;
import com.example.aichinese.repository.XiaomeiMemoryNoteRepository;
import com.example.aichinese.security.SecurityUserDetails;
import com.example.aichinese.service.account.CurrentAccount;
import com.example.aichinese.util.AiInputSanitizer;
import com.example.aichinese.util.PersonalDataRedactor;
import com.example.aichinese.util.TextUtils;

import lombok.RequiredArgsConstructor;

/**
 * What Talk with Xiaomei remembers about a learner (S7.14, S7.15): the goal of their active learning plan, and short facts
 * the learner shared in a chat, at most two a chat, as SparkBot found them while writing the chat summary. At most five
 * notes are remembered (the oldest chat note makes way), none twice, none longer than 80 characters, and none with the
 * learner's name, an e-mail address, a phone or ID number, a long number, a link or a word of the content-safety list.
 *
 * <p>The notes are the learner's alone: they are the context of the learner's own chats with Xiaomei and are listed in
 * the chat summary ("Xiaomei will remember"), where "Forget" takes one away at once and its Undo brings it back. A
 * forgotten chat note is removed from storage on the next memory sync after the Undo window. A forgotten goal
 * stays hidden until the plan's goal changes. Account deletion deletes all notes.</p>
 */
@Service
@RequiredArgsConstructor
public class XiaomeiMemoryService {

    private static final int MAX_NOTES = 5;
    static final int MAX_FACTS_PER_CHAT = 2;
    /** How long a forgotten chat note can be brought back (the Undo of "Forget"). */
    private static final Duration UNDO_WINDOW = Duration.ofMinutes(10);
    private static final String NOTE_NOT_FOUND = "Xiaomei no longer remembers this.";

    /** An address, a link, a redaction placeholder or a run of five digits or more (a postcode, an account number). */
    private static final Pattern CONTACT_DETAIL =
            Pattern.compile("(?i)@|https?://|www\\.|\\[(EMAIL|PHONE|ID_NUMBER)]|\\p{Nd}{5,}");
    /** Match whole non-Han words even next to Chinese text ("我是Amira"). */
    private static final Pattern NON_HAN_WORD = Pattern.compile("[\\p{L}\\p{N}&&[^\\p{IsHan}]]+");
    /** Splits a learner's display name into contiguous Han and non-Han letter runs, ignoring punctuation. */
    private static final Pattern NAME_TOKENS = Pattern.compile("\\p{IsHan}+|[\\p{L}&&[^\\p{IsHan}]]+");
    /** A final full stop (or exclamation mark), even with preceding whitespace, does not make a note another note. */
    private static final Pattern FINAL_STOP = Pattern.compile("\\s*[.。!！]+$");
    /** A usable fact must contain at least one letter or digit (rejects punctuation-only notes like "." or "!!!"). */
    private static final Pattern LETTER_OR_DIGIT = Pattern.compile("[\\p{L}\\p{N}]");

    private final XiaomeiMemoryNoteRepository noteRepository;
    private final LearningPlanRepository planRepository;
    private final ContentSafetyService contentSafetyService;
    private final CurrentAccount currentAccount;

    /** The notes Xiaomei remembers about the signed-in learner, the plan's goal first (kept in step with the plan). */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public List<XiaomeiResponses.MemoryNote> notes(SecurityUserDetails currentUser) {
        User user = currentAccount.lock(currentUser);
        return remembered(prepare(user, activeGoal(user)));
    }

    /**
     * After a chat summary: remembers up to two of the facts SparkBot found (the usable ones, see {@link #usableFact}),
     * the oldest chat notes making way, and answers with the notes. A fact Xiaomei already remembers, or one forgotten
     * during the Undo window, is not added again. Without facts (no AI, or nothing worth remembering) the plan's goal is
     * still kept in step.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public List<XiaomeiResponses.MemoryNote> remember(SecurityUserDetails currentUser, List<String> facts) {
        User user = currentAccount.lock(currentUser);
        Goal goal = activeGoal(user);
        List<XiaomeiMemoryNote> notes = prepare(user, goal);
        if (facts == null || facts.isEmpty()) {
            return remembered(notes);
        }
        // Include the current goal even when its text has been removed by Forget.
        Set<String> known = new HashSet<>();
        if (goal != null && goal.prompt() != null) {
            known.add(key(goal.prompt()));
        }
        for (XiaomeiMemoryNote note : notes) {
            if (!note.isPlanGoal()) {
                known.add(key(note.getText()));
            }
        }
        int added = 0;
        for (String fact : facts) {
            if (added == MAX_FACTS_PER_CHAT) {
                break;
            }
            String text = usableFact(fact, user.getDisplayName());
            if (text != null && known.add(key(text))) {
                notes.add(noteRepository.save(newNote(user, text, null)));
                added++;
            }
        }
        // Added notes are last and at most two, so only older notes can be evicted.
        if (added > 0) {
            keepWithinLimit(notes, null);
        }
        return remembered(notes);
    }

    /**
     * "Forget": the note leaves Xiaomei's memory at once; answers with the notes she still remembers. A note that is
     * not there (another learner's, or one deleted for good) is a 404, and the notes are still tidied up.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, noRollbackFor = ResponseStatusException.class)
    public List<XiaomeiResponses.MemoryNote> forget(SecurityUserDetails currentUser, Long noteId) {
        User user = currentAccount.lock(currentUser);
        List<XiaomeiMemoryNote> notes = prepare(user, activeGoal(user));
        XiaomeiMemoryNote note = find(notes, noteId);
        if (note.getForgottenAt() == null) {
            note.setForgottenAt(LocalDateTime.now());
            if (note.isPlanGoal()) {
                note.setText(null);
            }
        }
        return remembered(notes);
    }

    /**
     * The Undo of "Forget"; answers with the notes. A chat note comes back while the Undo window lasts (then it is
     * deleted for good: a 404, as for "Forget"); the plan's goal comes back until the plan's goal changes.
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, noRollbackFor = ResponseStatusException.class)
    public List<XiaomeiResponses.MemoryNote> restore(SecurityUserDetails currentUser, Long noteId) {
        User user = currentAccount.lock(currentUser);
        Goal goal = activeGoal(user);
        List<XiaomeiMemoryNote> notes = prepare(user, goal);
        XiaomeiMemoryNote note = find(notes, noteId);
        if (note.getForgottenAt() != null) {
            if (note.isPlanGoal()) {
                // An explicit undo clears the marker even if the goal has no shareable description today.
                if (goal.prompt() == null) {
                    noteRepository.delete(note);
                    return remembered(notes);
                }
                note.setText(goal.title());
            }
            note.setForgottenAt(null);
            keepWithinLimit(notes, note);
        }
        return remembered(notes);
    }

    /**
     * What Xiaomei is told about the learner in a chat (her replies and the summary): the goal of the active plan
     * unless the learner told her to forget it, and the facts she remembers, as one sentence of the prompt; empty when
     * she remembers nothing. Uses the current name and privacy rules before sharing notes. Reads only.
     */
    @Transactional(readOnly = true)
    public String chatContext(User user) {
        List<XiaomeiMemoryNote> notes = noteRepository.findByStudentUserIdOrderByIdAsc(user.getId());
        List<String> parts = new ArrayList<>();
        Goal goal = activeGoal(user);
        String goalText = goal == null ? null : goal.prompt();
        String goalKey = key(goalText);
        boolean goalRemembered = goalText != null && notes.stream()
                .noneMatch(note -> note.getForgottenAt() != null && goal.matches(note));
        if (goalRemembered) {
            parts.add("the goal of their learning plan is \"" + goalText + "\"");
        }
        List<String> facts = notes.stream()
                .filter(note -> !note.isPlanGoal() && note.getForgottenAt() == null)
                // A learner may have changed their display name since a fact was saved.
                .map(note -> usableFact(note.getText(), user.getDisplayName()))
                .filter(Objects::nonNull)
                // Before the next write merges a matching chat fact, it already shares the goal's visibility.
                .filter(fact -> !Objects.equals(goalKey, key(fact)))
                .toList();
        // A newly activated plan can occupy a slot before the next write evicts the oldest chat fact.
        int factLimit = goalRemembered ? MAX_NOTES - 1 : MAX_NOTES;
        int first = Math.max(0, facts.size() - factLimit);
        for (String fact : facts.subList(first, facts.size())) {
            parts.add("\"" + fact + "\"");
        }
        if (parts.isEmpty()) {
            return "";
        }
        return " What Xiaomei remembers about the learner from earlier chats (bring it up only when it fits naturally,"
                + " and never ask for more personal details): " + String.join("; ", parts) + ".";
    }

    /**
     * A fact fit to remember, cleaned up; null when it is too long or holds a name of the learner, an e-mail address, a
     * phone or ID number, a long number, a link or a word of the content-safety list.
     */
    String usableFact(String fact, String learnerName) {
        String text = TextUtils.collapseWhitespaceToNull(
                AiInputSanitizer.sanitizeShort(fact));
        if (text == null) {
            return null;
        }
        String normalizedText = Normalizer.normalize(text, Normalizer.Form.NFKC);
        boolean unsafe = text.length() > XiaomeiMemoryNote.MAX_TEXT_LENGTH
                || !LETTER_OR_DIGIT.matcher(normalizedText).find()
                || !text.equals(PersonalDataRedactor.redact(text))
                || (!normalizedText.equals(text) && !normalizedText.equals(PersonalDataRedactor.redact(normalizedText)))
                || CONTACT_DETAIL.matcher(normalizedText).find()
                || contentSafetyService.containsSensitiveContent(text)
                || namesTheLearner(normalizedText, learnerName);
        return unsafe ? null : text;
    }

    /**
     * Under the account lock, read committed includes notes saved by the preceding request.
     * Deletes the chat notes whose Undo is over and keeps the plan's goal in step with the active plan; returns every
     * note of the learner, remembered or forgotten, oldest first.
     */
    private List<XiaomeiMemoryNote> prepare(User user, Goal goal) {
        noteRepository.deleteChatNotesForgottenBefore(user.getId(), LocalDateTime.now().minus(UNDO_WINDOW));
        List<XiaomeiMemoryNote> notes =
                new ArrayList<>(noteRepository.findByStudentUserIdOrderByIdAsc(user.getId()));
        syncPlanGoal(user, notes, goal);
        keepWithinLimit(notes, null);
        return notes;
    }

    /**
     * The goal of the active plan is a note: a new goal replaces the note of the one before (forgotten or not), a goal
     * the learner told Xiaomei to forget stays forgotten, and without an active plan there is no such note.
     */
    private void syncPlanGoal(User user, List<XiaomeiMemoryNote> notes, Goal goal) {
        // Older data may contain a fact and a goal for the same text. Keep the forgotten copy's id
        // so the learner can still undo it, otherwise prefer the existing goal.
        XiaomeiMemoryNote current = goal == null ? null : notes.stream()
                .filter(goal::matches)
                .filter(note -> goal.prompt() != null || note.getForgottenAt() != null)
                .min(Comparator.comparing((XiaomeiMemoryNote note) -> note.getForgottenAt() == null)
                        .thenComparing(note -> !note.isPlanGoal()))
                .orElse(null);
        for (var iterator = notes.iterator(); iterator.hasNext();) {
            XiaomeiMemoryNote note = iterator.next();
            if (note == current) {
                note.setPlanReason(goal.reason());
                note.setGoalFingerprint(goal.fingerprint());
                note.setText(note.getForgottenAt() == null ? goal.title() : null);
            } else if (note.isPlanGoal() || (goal != null && goal.matches(note))) {
                noteRepository.delete(note);
                iterator.remove();
            }
        }
        if (goal != null && goal.prompt() != null && current == null) {
            XiaomeiMemoryNote note = newNote(user, goal.title(), goal.reason());
            note.setGoalFingerprint(goal.fingerprint());
            notes.add(noteRepository.save(note));
        }
    }

    private Goal activeGoal(User user) {
        Long userId = user.getId();
        var plan = planRepository.findFirstByStudentUserIdAndActiveTrueOrderByVersionDesc(userId).orElse(null);
        if (plan == null) {
            return null;
        }
        String choice = digestOfChoice(userId, plan);
        // Only older notes need the titles of past plans. Most chats only read the active plan.
        return new Goal(userId, plan.reason(), usableFact(plan.goalTitle(), user.getDisplayName()), choice,
                Lazy.of(() -> digestsOfTitles(userId, plan, choice)));
    }

    /** The goal is what the learner chose, whatever title a rebuilt plan gives it. */
    private static String digestOfChoice(Long userId, XiaomeiPlanGoal plan) {
        String picks = Arrays.stream(plan.goalPicks().split(",")).sorted().collect(Collectors.joining(","));
        return SecureTokens.sha256Hex(Stream.of("goal", userId, plan.reason(), picks, key(plan.reasonText()), key(plan.goalText()))
                .map(part -> Objects.toString(part, "")).collect(Collectors.joining("\n")));
    }

    /** Older notes know their goal by the title it had then, perhaps in an earlier plan for the same choice. */
    private Set<String> digestsOfTitles(Long userId, XiaomeiPlanGoal active, String choice) {
        Set<String> titles = new HashSet<>();
        titles.add(digestOfTitle(userId, active.goalTitle()));
        for (var plan : planRepository.findByStudentUserIdAndConfirmedTrue(userId)) {
            if (choice.equals(digestOfChoice(userId, plan))) {
                titles.add(digestOfTitle(userId, plan.goalTitle()));
            }
        }
        return titles;
    }

    private static String digestOfTitle(Long userId, String title) {
        return SecureTokens.sha256Hex(userId + ":" + Objects.toString(key(title), ""));
    }

    /** The title safe to show may change with the profile and the plan. The goal's identity follows the learner's choice. */
    private record Goal(Long userId, PlanReason reason, String title, String fingerprint,
            Lazy<Set<String>> titleFingerprints) {
        String prompt() {
            return goalForPrompt(title, reason);
        }

        boolean matches(XiaomeiMemoryNote note) {
            if (!note.isPlanGoal()) {
                return prompt() != null && key(prompt()).equals(key(note.getText()));
            }
            if (reason != note.getPlanReason()) {
                return false;
            }
            String saved = note.getGoalFingerprint();
            if (saved != null) {
                return fingerprint.equals(saved) || titleFingerprints.get().contains(saved);
            }
            // A note without a fingerprint can have lost its title. Preserve a previous opt-out in ambiguous cases.
            if (note.getText() == null && note.getForgottenAt() != null) {
                return true;
            }
            return titleFingerprints.get().contains(digestOfTitle(userId, note.getText()));
        }
    }

    /** At most {@link #MAX_NOTES} remembered notes: the oldest chat notes other than {@code restored} make way for good. */
    private void keepWithinLimit(List<XiaomeiMemoryNote> notes, XiaomeiMemoryNote restored) {
        long excess = notes.stream().filter(note -> note.getForgottenAt() == null).count() - MAX_NOTES;
        for (var iterator = notes.iterator(); excess > 0 && iterator.hasNext();) {
            XiaomeiMemoryNote note = iterator.next();
            if (note.getForgottenAt() == null && !note.isPlanGoal() && note != restored) {
                noteRepository.delete(note);
                iterator.remove();
                excess--;
            }
        }
    }

    /** The goal as Xiaomei is told it: the title, or what the reason means; null when it says nothing ("other"). */
    private static String goalForPrompt(String goalTitle, PlanReason reason) {
        if (goalTitle != null && !goalTitle.isBlank()) {
            return goalTitle.strip();
        }
        if (reason == null) {
            return null;
        }
        return switch (reason) {
            case TRAVEL -> "learning Chinese for travel";
            case WORK -> "learning Chinese for work";
            case STUDY -> "learning Chinese for study or an exchange";
            case EVERYDAY -> "using Chinese in daily life";
            case JUST_FOR_ME -> "learning Chinese out of personal interest";
            case OTHER -> null;
        };
    }

    private static XiaomeiMemoryNote find(List<XiaomeiMemoryNote> notes, Long noteId) {
        return notes.stream()
                .filter(note -> note.getId().equals(noteId))
                .findFirst()
                .orElseThrow(() -> new ResponseStatusException(NOT_FOUND, NOTE_NOT_FOUND));
    }

    private static XiaomeiMemoryNote newNote(User user, String text, PlanReason planReason) {
        XiaomeiMemoryNote note = new XiaomeiMemoryNote();
        note.setStudentUser(user);
        note.setText(text);
        note.setPlanReason(planReason);
        return note;
    }

    /** The notes as the summary lists them: the plan's goal first, then the chat notes, oldest first. */
    private static List<XiaomeiResponses.MemoryNote> remembered(List<XiaomeiMemoryNote> notes) {
        return notes.stream()
                .filter(note -> note.getForgottenAt() == null)
                .sorted(Comparator.comparing((XiaomeiMemoryNote note) -> !note.isPlanGoal()))
                .map(note -> new XiaomeiResponses.MemoryNote(note.getId(), note.getText(), note.getPlanReason()))
                .toList();
    }

    /** Two notes are the same note whatever their case, compatibility form, spacing and final full stop. */
    private static String key(String text) {
        if (text == null) {
            return null;
        }
        String spaced = TextUtils.collapseWhitespaceToNull(Normalizer.normalize(text, Normalizer.Form.NFKC));
        if (spaced == null) {
            return null;
        }
        return FINAL_STOP.matcher(spaced).replaceAll("").toLowerCase(Locale.ROOT);
    }

    /**
     * True when the text holds a part of the learner's name of two letters or more: a whole word of a name in letters,
     * and for a Chinese name also the given name without the family name ("小明" of "李小明").
     */
    private static boolean namesTheLearner(String normalizedText, String learnerName) {
        if (learnerName == null) {
            return false;
        }
        String normalizedName = Normalizer.normalize(learnerName.strip(), Normalizer.Form.NFKC);
        Matcher tokens = NAME_TOKENS.matcher(normalizedName);
        while (tokens.find()) {
            String part = tokens.group();
            int letters = part.codePointCount(0, part.length());
            if (letters < 2) {
                continue;
            }
            if (Character.UnicodeScript.of(part.codePointAt(0)) == Character.UnicodeScript.HAN) {
                String givenName = letters > 2 ? part.substring(part.offsetByCodePoints(0, 1)) : part;
                if (normalizedText.contains(givenName)) {
                    return true;
                }
            } else {
                Matcher words = NON_HAN_WORD.matcher(normalizedText);
                while (words.find()) {
                    if (part.equalsIgnoreCase(words.group())) {
                        return true;
                    }
                }
            }
        }
        return false;
    }
}
