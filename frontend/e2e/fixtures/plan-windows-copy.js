// Shift only the issue time and age check of level-check results, or the expiry check in confirm().
// Duration limits, date comparisons, signing and validation stay in force.
import { prepareWindowCopy } from './prepare-window-copy.js'

const shifted = 'com.example.aichinese.PlanWindowClock.at'
prepareWindowCopy({
  diagnostic: 'planWindows',
  clock: {
    type: 'Instant',
    name: 'PlanWindowClock',
    method: 'at(Instant base, String scope)',
    body: `      if (value.equals("0")) return base;
      if (!value.equals("assessment:1441") && !value.equals("draft:1500"))
        throw new IllegalStateException("Invalid plan window");
      if (!value.startsWith(scope + ":")) return base;
      return base.plusSeconds(60L * Integer.parseInt(value.substring(value.indexOf(":") + 1)));`,
  },
  replacements: [
    {
      source: 'service/learn/LevelCheckRunSigner',
      pattern: /long (issuedAt|now) = clock\.now\(\)\.getEpochSecond\(\);/g,
      count: 2,
      replacement: 'long $1 = ' + shifted + '(clock.now(), "assessment").getEpochSecond();',
    },
    {
      source: 'service/plan/LearningPlanService',
      pattern: /(requireSamePlan\(draft\.get\(\), basePlanId\);\s+Instant now = )clock\.now\(\);/g,
      count: 1,
      replacement: '$1' + shifted + '(clock.now(), "draft");',
    },
  ],
})
