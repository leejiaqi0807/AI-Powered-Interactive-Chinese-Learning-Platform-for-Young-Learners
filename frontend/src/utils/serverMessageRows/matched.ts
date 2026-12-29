/**
 * The backend refusals that pages act on, exactly as the backend sends them (see `hasServerMessage`). Each has its row
 * among the translated messages too, so `serverMessages.test.ts` finds one that the backend no longer sends.
 */
export const SERVER_MESSAGE = {
  // Accounts, passwords and forms
  ACCOUNT_UNAVAILABLE: 'This account is currently unavailable. Please contact the platform administrator.',
  EMAIL_ALREADY_REGISTERED: 'Email is already registered.',
  WRONG_CURRENT_PASSWORD: 'Current password is incorrect.',
  TOO_MANY_PASSWORDS: 'Too many wrong passwords. Please try again later.',
  RESET_EXPIRED: 'Reset token has expired. Please request a new one.',
  RESET_USED: 'Reset token has already been used.',
  RESET_INVALID: 'Reset token is invalid or has already been used.',
  VALIDATION_FAILED: 'The information you entered is incomplete or invalid. Please check it and try again.',
  // E-mail addresses, invites and users
  EMAIL_ALREADY_CONFIRMED: 'Your email address is already confirmed.',
  INVITE_INVALID: 'This invite link is invalid or has expired. Ask an admin to send a new one.',
  NO_PENDING_EMAIL_CHANGE: 'No email change is waiting for confirmation. Use Change email to start again.',
  INVITE_ACCEPTED: 'This invite was already accepted.',
  ACCOUNT_CHANGED: 'This account changed. Review the latest details before changing access.',
  REPLY_NOT_FOUND: 'Reply was not found.',
  // The learning plan
  BUILD_PLAN_FIRST: 'Build your learning plan first.',
  PLAN_CHANGED: 'Your learning plan changed while this request was running. Reload it and try again.',
  PATH_FINISHED: 'You have finished every lesson on your path. Set a new goal when more lessons are published.',
  PLAN_IN_PROGRESS: 'This plan update is in progress. Please try again shortly.',
  FINISH_LEVEL_CHECK_FIRST: 'Finish the level check first.',
  GOAL_DATE_PASSED: "This plan's goal date has passed. Build it again.",
  // AI Helper
  CHAT_GONE: 'AI chat session was not found.',
  CHECK_IN_PROGRESS: 'This practice check is in progress. Please try again shortly.',
  MEMORY_NOTE_GONE: 'Xiaomei no longer remembers this.',
  // Classes
  CLASS_NOT_FOUND: 'Class was not found.',
  JOIN_CLASS_TO_OPEN_LESSONS: 'Join this class to open its lessons.',
  LESSON_NOT_FOUND: 'Lesson was not found.',
  LESSON_UNAVAILABLE: 'This lesson is no longer available. Your progress is kept.',
  CLASS_ARCHIVED: 'This class is archived. You can still open its lessons and your results.',
  QUIZ_ATTEMPT_GONE: 'Quiz attempt was not found.',
  QUIZ_ATTEMPT_CHANGED: 'This quiz or your saved answers changed. Reload to review them.',
  QUIZ_QUESTIONS_LOCKED: 'Quiz questions cannot be changed after learners have submitted attempts.',
  // Learn, the level check
  LESSON_INCOMPLETE: 'Answer or skip every question before you finish the lesson.',
  LESSON_LOCKED: 'This lesson is still locked. Finish the lessons before it first.',
  LESSON_OFF_PATH: 'This lesson is not on the learning path.',
  QUESTION_NOT_IN_LESSON: 'This question is not part of the lesson.',
  QUESTION_NOT_IN_LEVEL_CHECK: 'This question is not part of the level check.',
  RESTART_LEVEL_CHECK: 'Start the level check again.',
} as const
