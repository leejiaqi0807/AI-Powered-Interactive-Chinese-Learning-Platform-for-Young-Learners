package com.example.aichinese.util;

import java.util.regex.Pattern;

/**
 * Removes obvious direct identifiers from learner-written text before it is sent to the
 * external AI provider (data minimisation, NFRSEC06).
 *
 * <p>Redacted, in this order:</p>
 * <ol>
 *   <li>e-mail addresses &rarr; {@value #EMAIL_PLACEHOLDER}</li>
 *   <li>Malaysian NRIC-like numbers ({@code ######-##-####} or 12 consecutive digits)
 *       &rarr; {@value #ID_NUMBER_PLACEHOLDER}</li>
 *   <li>phone numbers with an optional country or area code, including grouped local
 *       numbers &rarr; {@value #PHONE_PLACEHOLDER}</li>
 * </ol>
 *
 * <p>The patterns are deliberately conservative: short numbers used in learning content
 * (counting, prices, years, times, dates, lesson ids) and lists of round numbers are left untouched. This is a
 * best-effort safeguard, not a guarantee; the platform also never adds the learner's name,
 * e-mail address or account id to prompts.</p>
 */
public final class PersonalDataRedactor {

    public static final String EMAIL_PLACEHOLDER = "[EMAIL]";

    public static final String PHONE_PLACEHOLDER = "[PHONE]";

    public static final String ID_NUMBER_PLACEHOLDER = "[ID_NUMBER]";

    // Chinese prose can touch a Latin mailbox. Keep it unless a digit, punctuation or @ follows the Han name.
    // Bound the mixed-script suffix so alternating scripts cannot cause repeated scans of the entire message.
    private static final String MAILBOX_CHAR = "[\\p{L}\\p{M}\\p{Nd}.．＋＿－!#$%&'*+/=?^_`{|}~-]";
    private static final String NON_HAN = "(?:(?!\\p{IsHan})" + MAILBOX_CHAR + ")";
    private static final String MAILBOX = "(?<!" + NON_HAN + ")" + NON_HAN + "++" + MAILBOX_CHAR + "{0,64}+"
            + "|(?<!\\p{IsHan})\\p{IsHan}++(?!\\p{L})" + MAILBOX_CHAR + "{0,64}+";
    private static final String DOMAIN_CHAR = "[\\p{L}\\p{M}\\p{Nd}－-]";
    private static final String QUOTED_MAILBOX = "\"(?:[^\"\\\\\\r\\n]|\\\\[^\\r\\n]){1,64}\"";
    private static final String DOTTED_DOMAIN = DOMAIN_CHAR + "++(?:[.．]" + DOMAIN_CHAR + "++){0,63}[.．]"
            + "(?:[xX][nN]--[a-zA-Z0-9-]++|[\\p{IsLatin}\\p{M}]{2,}+|[\\p{L}\\p{M}]{2,}+)";
    private static final String ADDRESS_LITERAL = "\\[(?:[0-9]{1,3}(?:\\.[0-9]{1,3}){3}|[iI][pP][vV]6:[0-9a-fA-F:.]{2,45})\\]";
    // Match one local mail domain label without swallowing Chinese prose or the start of a dotted domain.
    private static final String LOCAL_DOMAIN = "(?:[\\p{IsLatin}\\p{M}\\p{Nd}－-]{1,63}+(?=\\p{IsHan})|"
            + DOMAIN_CHAR + "{1,63}+(?!" + DOMAIN_CHAR + "|[.．]" + DOMAIN_CHAR + "))";
    private static final Pattern EMAIL_PATTERN = Pattern.compile(
            "(?:" + QUOTED_MAILBOX + "|" + MAILBOX + ")[@＠]"
                    + "(?:" + ADDRESS_LITERAL + "|" + DOTTED_DOMAIN + "|" + LOCAL_DOMAIN + ")");

    // Pasted number groups can have several spaces around a dash, but must not span lines.
    private static final String SEP = "(?:[\\p{Zs}\\t]*+\\p{Pd}[\\p{Zs}\\t]*+|[\\p{Zs}\\t]++|[.．])";

    private static final Pattern NRIC = Pattern.compile(
            "(?<![\\d+＋\\p{Pd}])(?:\\d{6}" + SEP + "\\d{2}" + SEP + "\\d{4}|\\d{12})(?![\\d\\p{Pd}])",
            Pattern.UNICODE_CHARACTER_CLASS);

    // A dotted final group needs four digits to distinguish a phone number from part of an IPv4 address.
    private static final String PHONE_GROUPS = SEP + "?\\d{3,4}" + SEP + "?(?:\\d{4}|(?<![.．])\\d{3})";
    private static final String INTERNATIONAL = "[+＋]\\d{1,3}" + SEP + "?(?:[(（][0０][)）]" + SEP + "?)?"
            + "(?:(?:[(（]\\d{1,4}[)）]|\\d{1,4})" + PHONE_GROUPS + "|\\d{4}" + SEP + "?\\d{4})";
    // Learners practise counting: 100000000, or at least three round numbers or years ("100 200 300", "2024 2025 2026").
    // Four other digits after the list are the end of a phone number ("60 10 300 4567"). A number matches COUNTED in one
    // way only, and the list is possessive and bounded, so a long one takes neither time nor stack.
    private static final String COUNTED = "(?:(?![0０])\\d(?:[0０]+|(?![0０])\\d[0０]{2,})"
            + "|(?:[1１][9９]|[2２][0０])(?![0０]{2})\\d{2})(?!\\d)";
    private static final String NUMBERS = "(?![0０])\\d{1,3}[0０]{6,}(?!\\d)"
            + "|" + COUNTED + "(?:[\\p{Zs}\\t]++" + COUNTED + "){2,60}+(?!" + SEP + "(?!" + COUNTED + ")\\d{4}(?!\\d))";
    /** Group 1 is a number or a list of them, which stays as it is. */
    private static final Pattern PHONE = Pattern.compile(
            "(?<![A-Za-z\\d+＋])(?:(" + NUMBERS + ")|(?:"
                    + INTERNATIONAL
                    + "|(?:[(（]\\d{2,4}[)）]|\\d{2,4})" + PHONE_GROUPS
                    // Local 4+4 grouping. Restrict the prefix to avoid matching pairs of years.
                    + "|[689６８９]\\d{3}" + SEP + "\\d{4}"
                    + ")(?:[xX]\\d{1,6})?(?![A-Za-z\\d]))",
            Pattern.UNICODE_CHARACTER_CLASS);

    private PersonalDataRedactor() {
    }

    /**
     * Returns the text with direct identifiers replaced by placeholders.
     *
     * @param text learner-supplied text; may be {@code null}
     * @return the redacted text, or {@code null} when the input is {@code null}
     */
    public static String redact(String text) {
        if (text == null || text.isEmpty()) {
            return text;
        }
        String withoutEmails = redactEmails(text, EMAIL_PLACEHOLDER);
        if (withoutEmails.codePoints().noneMatch(Character::isDigit)) {
            return withoutEmails;
        }
        String withoutIdNumbers = NRIC.matcher(withoutEmails).replaceAll(ID_NUMBER_PLACEHOLDER);
        return PHONE.matcher(withoutIdNumbers).replaceAll(match -> match.group(1) == null ? PHONE_PLACEHOLDER : "$0");
    }

    /** Remove invisible controls before matching contacts, and redact before a length limit can split an identifier. */
    public static String sanitizeAndRedact(String value, int maxLength) {
        String redacted = redact(AiInputSanitizer.sanitizeUnbounded(value));
        return TextUtils.trimToNull(TextUtils.safeTruncate(redacted, maxLength));
    }

    /** Leaves out nothing but e-mail addresses; {@code null} stays {@code null}. */
    public static String redactEmails(String text, String replacement) {
        return text == null || (text.indexOf('@') < 0 && text.indexOf('＠') < 0)
                ? text : EMAIL_PATTERN.matcher(text).replaceAll(replacement);
    }
}
