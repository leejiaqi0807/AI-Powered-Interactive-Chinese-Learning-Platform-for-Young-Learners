import { expect, it } from 'vitest'
import { afterReview, reviewOrigin } from './reviewOrigin'

it('takes learners back to the same active lesson after corrections', () => {
  expect(afterReview({ fromStudy: '13' })).toEqual({ name: 'student-learn-lesson', params: { lessonId: '13' } })
  expect(afterReview({ fromLesson: '20', fromClass: '8' })).toEqual({
    name: 'student-class-lesson',
    params: { classId: '8', lessonId: '20' },
  })
  expect(afterReview({ fromHome: '1' })).toEqual({ name: 'student-home' })
})
it('discards arbitrary return paths and partial or malformed route parameters', () => {
  expect(afterReview({ fromStudy: '//example.com', fromClass: '4' })).toBeNull()
  expect(reviewOrigin({ fromClass: '-1', fromLesson: '4', source: 'LEARN' })).toEqual({})
  expect(reviewOrigin({ fromStudy: ['1', '2'], redirect: '/admin' })).toEqual({})
})
