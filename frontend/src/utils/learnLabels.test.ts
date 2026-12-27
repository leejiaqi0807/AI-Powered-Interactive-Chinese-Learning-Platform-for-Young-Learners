import { describe, expect, it } from 'vitest'

import { adminLearningPathMessages } from '@/plugins/adminLearningPathMessages'
import { adminLearningSharedMessages } from '@/plugins/adminLearningSharedMessages'
import { adminPracticeLibraryMessages } from '@/plugins/adminPracticeLibraryMessages'
import { learnBadgeMessages } from '@/plugins/learnBadgeMessages'
import { practiceTypeMessages } from '@/plugins/practiceTypeMessages'
import { PRACTICE_TYPES } from '@/types/learn'

import { isRecord } from './isRecord'
import { BADGES } from './learnBadges'
import { DIFFICULTY_KEYS, PRACTICE_ITEM_KEYS, SKILL_KEYS, STATUS_KEYS } from './learnLabels'

/** True when a full `namespace.key` (or `namespace.group.key`) exists in every locale of the bundle. */
function hasKey(bundle: Record<string, object>, namespace: string, fullKey: string): boolean {
  const [prefix, ...path] = fullKey.split('.')
  const message = (messages: object) =>
    path.reduce<unknown>((node, key) => (isRecord(node) ? node[key] : undefined), messages)
  return prefix === namespace && Object.values(bundle).every((messages) => typeof message(messages) === 'string')
}

describe('Learn labels and badges', () => {
  it('maps every practice type, skill, difficulty and status to an existing message', () => {
    for (const type of PRACTICE_TYPES) {
      const key = `practiceType.${type}`
      expect(hasKey(practiceTypeMessages, 'practiceType', key), key).toBe(true)
      const { label, add } = PRACTICE_ITEM_KEYS[type]
      expect(hasKey(adminPracticeLibraryMessages, 'adminLearning', label), label).toBe(true)
      if (add) expect(hasKey(adminPracticeLibraryMessages, 'adminLearning', add), add).toBe(true)
    }
    for (const key of [...Object.values(SKILL_KEYS), ...Object.values(DIFFICULTY_KEYS)]) {
      expect(hasKey(adminLearningPathMessages, 'adminLearning', key), key).toBe(true)
    }
    for (const key of Object.values(STATUS_KEYS)) {
      expect(hasKey(adminLearningSharedMessages, 'adminLearning', key), key).toBe(true)
    }
  })

  it('names every badge and its rule in every language', () => {
    const badges = Object.entries(BADGES)
    expect(badges).toHaveLength(8)
    for (const [badge, rule] of badges) {
      expect(hasKey(learnBadgeMessages, 'badges', rule.nameKey), badge).toBe(true)
      expect(hasKey(learnBadgeMessages, 'badges', rule.ruleKey), badge).toBe(true)
    }
    expect(new Set(badges.map(([, rule]) => rule.icon)).size).toBe(badges.length)
  })
})
