// Supplemental observation in a private desktop copy. Leave the host, database and session clocks alone.
import { prepareWindowCopy } from './prepare-window-copy.js'

const sources = [
  'service/account/EmailConfirmationService',
  'service/account/EmailVerificationTokenClaimer',
  'service/admin/AdminInviteService',
  'service/support/SupportService',
  'service/NotificationService',
  'entity/SupportRequest',
  'entity/base/BaseEntity',
]

prepareWindowCopy({
  diagnostic: 'longWindows',
  clock: {
    type: 'LocalDateTime',
    name: 'WindowClock',
    method: 'now()',
    body: `      int minutes = Integer.parseInt(value);
      if (minutes < 0 || minutes > 40 * 24 * 60) throw new IllegalArgumentException("Clock out of range");
      return LocalDateTime.now().plusMinutes(minutes);`,
  },
  replacements: sources.map((source) => ({
    source,
    pattern: /\bLocalDateTime\.now\(\)/g,
    replacement: 'com.example.aichinese.WindowClock.now()',
  })),
})
