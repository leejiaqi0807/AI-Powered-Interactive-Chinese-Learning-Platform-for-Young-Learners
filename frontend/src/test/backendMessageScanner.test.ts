import { describe, expect, it } from 'vitest'

import { BackendMessageExtractor, javaStringLiterals, messageText } from './backendMessageScanner'
import { tokenize } from './javaSourceIndex'

/** The text of every message the extractor finds, sorted. */
function sortedTexts(extractor: BackendMessageExtractor): string[] {
  return extractor
    .extract()
    .map(({ parts }) => messageText(parts))
    .sort()
}

/** `status text` of every message the extractor finds, in the order found. */
function statusTexts(extractor: BackendMessageExtractor): string[] {
  return extractor.extract().map(({ status, parts }) => `${status} ${messageText(parts)}`)
}

/** `status example|template: text` of every message the extractor finds, sorted. */
function kindTexts(extractor: BackendMessageExtractor): string[] {
  return extractor
    .extract()
    .map(({ status, parts, example }) => `${status} ${example ? 'example' : 'template'}: ${messageText(parts)}`)
    .sort()
}

describe('backend message source scanning', () => {
  it('joins adjacent Java string literals and ignores quoted text inside comments', () => {
    const extractor = new BackendMessageExtractor([
      { path: 'Example.java', source: 'class Example { String s = "One " + /* "retired" */ "message."; }' },
    ])
    expect(javaStringLiterals(extractor.files)).toEqual(new Set(['one message']))
  })

  it.each([
    ['class Example { /* unfinished', 'Unterminated Java block comment.'],
    ['class Example { String message = """ unfinished', 'Unterminated Java text block.'],
    ['class Example { String message = "unfinished', 'Unterminated Java string literal.'],
    ['class Example { String message = "ends with escape\\', 'Unterminated Java string literal.'],
    ["class Example { char c = 'x", 'Unterminated Java character literal.'],
  ])('rejects an unfinished source instead of looping: %s', (source, message) => {
    expect(() => tokenize(source)).toThrow(message)
  })

  it('unescapes Java escapes including unicode sequences, quotes, and backslashes', () => {
    const tokens = tokenize('String s = "Line\\n\\t\\"quoted\\" \\\\ \\u4f60\\u597d";')
    const text = tokens.find((token) => token.kind === 'text')
    expect(text?.value).toBe('Line\n\t"quoted" \\ 你好')
  })

  it('respects a CR line ending and escaped triple quotes inside a Java text block', () => {
    const source = '// ignored\r""" \n  Say \\""" here\n  """ "message"'
    expect(tokenize(source)).toEqual([
      { kind: 'text', value: ' \n  Say \\""" here\n  ' },
      { kind: 'text', value: 'message' },
    ])
  })

  it('reports a recursive variable expansion instead of overflowing the stack', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          void fail() {
            String reason = "Invalid value";
            reason = reason + "!";
            throw new ResponseStatusException(BAD_REQUEST, reason);
          }
        }`,
      },
    ])
    expect(() => extractor.extract()).toThrow('Cyclic message expression in Example.java.')
    // A failed scan must not leave expansion state behind for the next attempt.
    expect(() => extractor.extract()).toThrow('Cyclic message expression in Example.java.')
  })

  it.each(['text', 'text + "!"'])('reports circular exception and notification forwarding via %s', (arg) => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Loop.java',
        source: `class Loop {
          void send(String message) {
            relay(message);
            Notification note = new Notification();
            note.setMessage(message);
            throw new ResponseStatusException(BAD_REQUEST, message);
          }
          void relay(String text) {
            send(${arg});
          }
        }`,
      },
    ])
    expect(() => extractor.extract()).toThrow(/Cyclic message forwarding.*Loop/)
    expect(() => extractor.notificationTexts()).toThrow(/Cyclic message forwarding.*Loop/)
  })

  it('reads fully qualified exception constructors without mistaking method calls for them', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          void fail() {
            log.ResponseStatusException(CONFLICT, "Unrelated call");
            throw new org.springframework.web.server.ResponseStatusException(CONFLICT, "Changed.");
          }
          void retry() {
            throw new example.RetryLaterException("Try later.", delay);
          }
        }`,
      },
    ])
    expect(statusTexts(extractor).sort()).toEqual(['409 Changed.', '429 Try later.'])
  })

  it('reads a helper that picks one of several fixed messages', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          void archive(Item item) {
            throw new ResponseStatusException(CONFLICT, refusal(item));
          }
          private static String refusal(Item item) {
            if (item.isNew()) {
              return "This item is new.";
            }
            return "This item is in use.";
          }
        }`,
      },
    ])
    expect(statusTexts(extractor)).toEqual(['409 This item is new.', '409 This item is in use.'])
  })

  it('follows polymorphic problemWith validation across inner supports and keeps an unfamiliar return visible', () => {
    const messages = (last: string) =>
      new BackendMessageExtractor([
        {
          path: 'PracticeCatalog.java',
          source: `class PracticeCatalog {
          static final String REQUIRED = "A set needs material.";
          abstract class TypeSupport {
            abstract String problemWith(Request request);
            void validate(Request request) {
              String problem = problemWith(request);
              if (problem != null) throw new ResponseStatusException(BAD_REQUEST, problem);
            }
          }
          final class Cards extends TypeSupport {
            String problemWith(Request request) {
              if (request.isEmpty()) return REQUIRED;
              return null;
            }
          }
          final class Tracing extends TypeSupport {
            String problemWith(Request request) {
              if (request.missingStrokes()) return "Enter the strokes.";
              return ${last};
            }
          }
        }`,
        },
      ])
        .extract()
        .map(({ parts }) => messageText(parts))

    expect(messages('null')).toEqual(['A set needs material.', 'Enter the strokes.'])
    expect(messages('unknownSupplier.get()')).toEqual(['{}'])
  })

  it('reads each text a switch helper picks, and a sum in brackets as one value', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          void archive(Item item, int rank) {
            throw new ResponseStatusException(CONFLICT, "Rank " + (rank + 1) + " keeps the " + kind(item) + ".");
          }
          private static String kind(Item item) {
            return switch (item.type()) {
              case NEW -> "new item";
              case USED, BROKEN -> "used item";
            };
          }
        }`,
      },
    ])
    expect(statusTexts(extractor)).toEqual(['409 Rank {} keeps the new item.', '409 Rank {} keeps the used item.'])
  })

  it('tracks fixed and templated messages thrown through parameterized HTTP status helpers', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          void handle(User user) {
            failFixed(CONFLICT);
            failDetail(BAD_REQUEST, user.getName());
            failDetail(NOT_FOUND, "Lesson");
          }
          private void failFixed(HttpStatus status) {
            throw new ResponseStatusException(status, "Fixed text.");
          }
          private void failDetail(HttpStatus status, String detail) {
            throw new ResponseStatusException(status, detail + " is invalid.");
          }
        }`,
      },
    ])
    expect(kindTexts(extractor)).toEqual([
      '400 template: {} is invalid.',
      '404 example: Lesson is invalid.',
      '404 template: {} is invalid.',
      '409 template: Fixed text.',
    ])
  })

  it('follows a notification text through the methods that pass it on to where it is written', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'NotificationService.java',
        source: `class NotificationService {
          public void safeCreateNotification(User user, String title, String message) { create(user, title, message); }
          private void create(User user, String title, String message) {
            Notification notification = new Notification();
            notification.setTitle(title);
            notification.setMessage(message);
          }
        }`,
      },
      {
        path: 'LessonService.java',
        source: `class LessonService {
          private static final String TITLE = "Lesson moved";
          void move(User recipient, Lesson lesson, boolean early) {
            tell(recipient, TITLE, lesson.getTitle() + (early ? " starts earlier." : " starts later."));
            notificationService.safeCreateNotification(recipient, "Note", summary(lesson));
            notificationService.safeCreateNotification(recipient, String.format("%s", lesson), "x" + lesson);
          }
          private void tell(User user, String title, String message) {
            notificationService.safeCreateNotification(user, title, message);
          }
          static String summary(Lesson lesson) {
            return "About " + lesson.getTitle() + ".";
          }
        }`,
      },
    ])
    const texts = extractor
      .notificationTexts()
      .map(({ file, field, parts }) => `${file} ${field}: ${messageText(parts)}`)
    // String.format is not parsed: it remains a single `{}` hole, as asserted below.
    expect(texts.sort()).toEqual([
      'LessonService.java message: About {}.',
      'LessonService.java message: x{}',
      'LessonService.java message: {} starts earlier.',
      'LessonService.java message: {} starts later.',
      'LessonService.java title: Lesson moved',
      'LessonService.java title: Note',
      'LessonService.java title: {}',
    ])
  })

  it('reads stringList, cross-class constants, zero-arg fixed getters, and keeps local finals out of class constants', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Shared.java',
        source: `class Shared {
          private static final List<String> HINTS = List.of("first hint", "second hint");
          static final String SHARED_MSG = "From shared constant.";
          static String fixedGetter() { return "From fixed getter."; }
          void shadow() {
            final String SHARED_MSG = "Local shadow should not leak.";
            log(SHARED_MSG);
          }
        }`,
      },
      {
        path: 'Caller.java',
        source: `class Caller {
          void fail(boolean first) {
            throw new ResponseStatusException(BAD_REQUEST, first ? Shared.SHARED_MSG : Shared.fixedGetter());
          }
        }`,
      },
    ])
    expect(extractor.stringList('Shared', 'HINTS')).toEqual(['first hint', 'second hint'])
    expect(extractor.stringConstant('Shared', 'SHARED_MSG')).toBe('From shared constant.')
    expect(sortedTexts(extractor)).toEqual(['From fixed getter.', 'From shared constant.'])
  })

  it('flags the specific unresolved pass-through hint even when other list entries are readable', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Resolver.java',
        source: 'class Resolver { static final List<String> HINTS = List.of("Known", Settings.hint()); }',
      },
    ])

    expect(() => extractor.stringList('Resolver', 'HINTS')).toThrow('Cannot resolve Resolver.HINTS item 2')
  })

  it('resolves record-component forwarding using the receiver declared type without leaking unrelated records', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'UploadPolicy.java',
        source: `public record UploadPolicy(long maxBytes, String tooLargeMessage) {}`,
      },
      {
        path: 'OtherDto.java',
        source: `public record OtherDto(String tooLargeMessage) {}`,
      },
      {
        path: 'UploadService.java',
        source: `class UploadService {
          static final UploadPolicy IMAGE = new UploadPolicy(1024, "Image is too large.");
          void check(UploadPolicy policy) {
            throw new ResponseStatusException(PAYLOAD_TOO_LARGE, policy.tooLargeMessage());
          }
          void unusedOther() {
            new OtherDto("Unrelated DTO message.");
          }
        }`,
      },
    ])
    expect(statusTexts(extractor)).toEqual(['413 Image is too large.'])
  })

  it('keeps quoted operators in a message instead of evaluating them as Java syntax', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          void fail() {
            throw new ResponseStatusException(BAD_REQUEST, "Retry" + "?" + " Reason" + ":" + " expired.");
          }
        }`,
      },
    ])
    expect(statusTexts(extractor)).toEqual(['400 Retry? Reason: expired.'])
  })

  it('handles nested ternaries, generic wildcards, parenthesised constants, and numeric sums cleanly', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          static final String EARLY = "too early";
          static final String LATE = "too late";
          void fail(boolean a, boolean b, Object list, int count) {
            throw new ResponseStatusException(BAD_REQUEST, a ? b ? "First." : "Second." : "Third.");
            throw new ResponseStatusException(BAD_REQUEST, list instanceof List<?> ? "Empty list." : "Full list.");
            throw new ResponseStatusException(BAD_REQUEST, "Item " + (countOf("a") + 1) + " is " + (a ? EARLY : LATE) + ".");
          }
        }`,
      },
    ])
    expect(sortedTexts(extractor)).toEqual([
      'Empty list.',
      'First.',
      'Full list.',
      'Item {} is too early.',
      'Item {} is too late.',
      'Second.',
      'Third.',
    ])
  })

  it('treats compound += local mutations as opaque and ignores assignments after the throw', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          void compounded() {
            String msg = "Base";
            msg += " extra";
            throw new ResponseStatusException(BAD_REQUEST, msg);
          }
          void assignedLater(boolean stop) {
            String msg = "Before throw.";
            if (stop) throw new ResponseStatusException(BAD_REQUEST, msg);
            msg = "After throw.";
          }
        }`,
      },
    ])
    expect(sortedTexts(extractor)).toEqual(['Before throw.', '{}'])
  })

  it('reads return statements inside arrow-switch arms while still skipping lambda block bodies', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Example.java',
        source: `class Example {
          void run(Item item) {
            throw new ResponseStatusException(BAD_REQUEST, reason(item));
          }
          private static String reason(Item item) {
            switch (item.kind()) {
              case A -> {
                item.tags().stream().filter(t -> {
                  return t.isActive();
                }).toList();
                return "Kind A is closed.";
              }
              default -> {
                return "Kind is closed.";
              }
            }
          }
        }`,
      },
    ])
    expect(sortedTexts(extractor)).toEqual(['Kind A is closed.', 'Kind is closed.'])
  })

  it('tracks multi-hop status and multi-slot parameter forwarding while keeping private sinks and uncalled sinks accurate', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'A.java',
        source: `class A {
          void entry() {
            relay(NOT_FOUND, "Audio", "URL");
          }
          private void relay(HttpStatus status, String kind, String field) {
            fail(status, kind, field);
          }
          private void fail(HttpStatus status, String kind, String field) {
            throw new ResponseStatusException(status, kind + " " + field + " is invalid.");
          }
          void uncalled(String secret) {
            throw new ResponseStatusException(BAD_REQUEST, secret);
          }
        }`,
      },
      {
        path: 'B.java',
        source: `class B {
          void unrelated() {
            this.fail(CONFLICT, "Ignored", "Call");
          }
        }`,
      },
    ])
    expect(kindTexts(extractor)).toEqual([
      '400 template: {}',
      '404 example: Audio URL is invalid.',
      '404 template: {} {} is invalid.',
    ])
  })

  it('recognises var-declared Notifications, scopes entities per method, and keeps uncalled notification sinks visible', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'NoticeService.java',
        source: `class NoticeService {
          void send(String body) {
            var note = new Notification();
            note.setTitle("Alert");
            note.setMessage("Detail: " + body);
          }
          void other(OtherEntity note) {
            note.setTitle("Not a notification");
          }
        }`,
      },
    ])
    expect(
      extractor
        .notificationTexts()
        .map(({ field, parts }) => `${field}: ${messageText(parts)}`)
        .sort(),
    ).toEqual(['message: Detail: {}', 'title: Alert'])
  })

  it('indexes constants and methods inside Java records without treating the record header as a method', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'EmailSettings.java',
        source: `public record EmailSettings(String host) {
          static final String INVALID = "Host is invalid.";
          void validate() {
            throw new ResponseStatusException(BAD_REQUEST, INVALID);
          }
        }`,
      },
    ])
    expect(extractor.stringConstant('EmailSettings', 'INVALID')).toBe('Host is invalid.')
    expect(extractor.extract().map(({ parts }) => messageText(parts))).toEqual(['Host is invalid.'])
  })

  it('keeps punctuation string literals from confusing arrow-switch arms and ternary branches', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Punctuation.java',
        source: `class Punctuation {
          void check(String token, boolean comma) {
            throw new ResponseStatusException(BAD_REQUEST, explain(token));
            throw new ResponseStatusException(BAD_REQUEST, "Expected " + (comma ? "," : ";") + ".");
          }
          private static String explain(String token) {
            switch (token) {
              case ";" -> {
                return "Semicolon is not allowed.";
              }
              case "(" -> {
                return "Parenthesis is not allowed.";
              }
              default -> {
                return "Token is not allowed.";
              }
            }
          }
        }`,
      },
    ])
    expect(sortedTexts(extractor)).toEqual([
      'Expected ,.',
      'Expected ;.',
      'Parenthesis is not allowed.',
      'Semicolon is not allowed.',
      'Token is not allowed.',
    ])
  })

  it('keeps parenthesised arithmetic with int/long constants opaque while concatenating string constants', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'Limits.java',
        source: `class Limits {
          static final int MAX = 5;
          static final String PREFIX = "v";
          void fail(int count) {
            throw new ResponseStatusException(BAD_REQUEST, "Limit is " + (MAX + 1) + " and " + (count + MAX) + ".");
            throw new ResponseStatusException(BAD_REQUEST, "Tag " + (PREFIX + 1) + ".");
          }
        }`,
      },
    ])
    expect(sortedTexts(extractor)).toEqual(['Limit is {} and {}.', 'Tag v1.'])
  })

  it('indexes multi-argument generic parameters accurately and scopes package-private constructor locals', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'GenericHelper.java',
        source: `class GenericHelper {
          GenericHelper(int capacity) {
            final String LOCAL_ONLY = "Constructor local should not become a class constant.";
            for (int i = 0; i < capacity; i++) {}
          }
          void run(Map<String, Object> payload) {
            failWithMap(payload, "Missing field in payload.");
          }
          private void failWithMap(Map<String, Object> metadata, String detail) {
            throw new ResponseStatusException(BAD_REQUEST, detail);
          }
        }`,
      },
    ])
    expect(extractor.files[0]?.constants.has('LOCAL_ONLY')).toBe(false)
    expect(extractor.files[0]?.fieldTypes.has('i')).toBe(false)
    expect(statusTexts(extractor)).toEqual(['400 Missing field in payload.'])
  })

  it('handles single-return null overrides, "->" switch literals, concatenated List.of entries, and parameterized status with record components', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'UploadPolicy.java',
        source: `public record UploadPolicy(long maxBytes, String tooLargeMessage) {}`,
      },
      {
        path: 'EdgeCases.java',
        source: `class EdgeCases {
          static final String PART = "second ";
          private static final List<String> HINTS = List.of("first " + "hint", PART + "hint");
          static final UploadPolicy IMAGE = new UploadPolicy(1024, "Image exceeds limit.");

          abstract class Check {
            abstract String problemWith(String value);
            void run(String value) {
              String issue = problemWith(value);
              if (issue != null) throw new ResponseStatusException(BAD_REQUEST, issue);
            }
          }
          final class NoOpCheck extends Check {
            String problemWith(String value) { return null; }
          }
          final class TernaryCheck extends Check {
            String problemWith(String value) { return value.isEmpty() ? "Value is required." : null; }
          }

          void handle(String token, UploadPolicy policy) {
            throw new ResponseStatusException(BAD_REQUEST, arrowReason(token));
            failPolicy(PAYLOAD_TOO_LARGE, policy);
          }

          private void failPolicy(HttpStatus status, UploadPolicy policy) {
            throw new ResponseStatusException(status, policy.tooLargeMessage());
          }

          private static String arrowReason(String token) {
            return switch (token) {
              case "->" -> "Arrow token is not allowed.";
              default -> "Other token is not allowed.";
            };
          }
        }`,
      },
    ])

    expect(extractor.stringList('EdgeCases', 'HINTS')).toEqual(['first hint', 'second hint'])
    expect(statusTexts(extractor).sort()).toEqual([
      '400 Arrow token is not allowed.',
      '400 Other token is not allowed.',
      '400 Value is required.',
      '413 Image exceeds limit.',
    ])
  })

  it('distinguishes mark operators from string/char literals, literal receivers, and qualified field or enum labels', () => {
    const extractor = new BackendMessageExtractor([
      {
        path: 'UploadPolicy.java',
        source: `public record UploadPolicy(long maxBytes, String tooLargeMessage) {}`,
      },
      {
        path: 'TokenKinds.java',
        source: `class TokenKinds {
          static final UploadPolicy IMAGE = new UploadPolicy(1024, "Should not leak to literal receiver.");

          void check(int mode) {
            String equalsSign = "=";
            String joined = equalsSign + "=";
            throw new ResponseStatusException(BAD_REQUEST, joined);
            throw new ResponseStatusException(BAD_REQUEST, "Char " + '(' + " is invalid.");
            throw new ResponseStatusException(BAD_REQUEST, "x".tooLargeMessage());
            OtherEntity note = new OtherEntity();
            Notification.note = 1;
            switch (mode) {
              case Notification.note:
                note.setTitle("Not a notification.");
                break;
            }
          }
        }`,
      },
    ])

    expect(sortedTexts(extractor)).toEqual(['==', 'Char {} is invalid.', '{}'])
    expect(extractor.notificationTexts()).toEqual([])
  })
})
