import type { Page } from '@playwright/test'
import { fixtureSql } from './localDatabase'
import { useLocalSpeech } from './localSpeech'
import { drawClassStroke } from './studentSupport'
import { expect, registerStudent, requireFixture } from './support'

export function readFixture<T>(select: string): T[] {
  return fixtureSql(select)
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(Buffer.from(line, 'hex').toString('utf8')))
}

interface QuestionKey {
  lesson: number
  option: number | null
  answer: string | null
  other: number | null
}

async function quiz(page: Page, questions: QuestionKey[], hits: number) {
  expect(questions).toHaveLength(5)
  for (const [index, q] of questions.entries()) {
    if (q.option !== null) {
      const option = index < hits ? q.option : requireFixture(q.other, 'wrong answer')
      await page.getByTestId('quiz-option-' + option).click()
    } else {
      await page.locator('input[id^=answer-]').fill(requireFixture(q.answer, 'gap answer'))
    }
    await page.getByTestId(index === questions.length - 1 ? 'quiz-submit' : 'quiz-next').click()
  }
  await expect(page.getByTestId('quiz-result')).toContainText(hits * 20 + '%')
  await page.getByTestId('quiz-result-next').click()
  await expect(page.locator('.student-lesson-best-figure')).toHaveText(hits * 20 + '%')
}

// Only the external player is simulated. Real app controls mount it, recover from an interruption and save the event.
async function externalPlayer(page: Page) {
  await page.context().route('https://www.youtube.com/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/results') {
      await route.fulfill({ contentType: 'text/plain', body: url.searchParams.get('search_query') ?? '' })
      return
    }
    expect(url.pathname).toBe('/iframe_api')
    await route.fulfill({
      contentType: 'application/javascript',
      body: `
      let interrupt=true
      window.YT={Player: class {
        constructor(mount,options) {
          this.options=options
          this.control=document.createElement('button')
          this.control.textContent='End local clip'
          this.control.dataset.start=String(options.playerVars.start)
          this.control.dataset.video=options.videoId
          this.control.onclick=()=>options.events.onStateChange({target:this,data:0})
          mount.replaceChildren(this.control)
          queueMicrotask(()=>options.events.onReady({target:this}))
        }
        getVideoUrl(){return 'https://www.youtube.com/watch?v='+this.options.videoId}
        getCurrentTime(){return 15}
        destroy(){this.control.remove()}
        playVideo(){
          if(interrupt){
            interrupt=false
            this.options.events.onError({target:this})
          }
        }
      }}
    `,
    })
  })
}

async function watch(page: Page, lesson: number, url: string, first: boolean) {
  const watched = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith(`/lessons/${lesson}/video/watched`))
  const source = new URL(url)
  if (source.pathname === '/results') {
    const link = page.getByRole('link', { name: /Find videos/ })
    await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    const destination = page.waitForEvent('popup')
    await link.click()
    const tab = await destination
    try {
      await expect(tab).toHaveURL(url)
      await expect(tab.locator('body')).toContainText(
        requireFixture(source.searchParams.get('search_query'), 'video keywords'),
      )
    } finally {
      await tab.close()
    }
    await page.getByRole('button', { name: 'Mark as watched' }).click()
    await expect(page.getByRole('button', { name: 'Watched', exact: true })).toBeDisabled()
  } else {
    const id = requireFixture(source.searchParams.get('v'), 'video id')
    expect(id).toMatch(/^[A-Za-z0-9_-]{11}$/)
    await page.getByTestId('video-play').click()
    if (first) {
      await expect(page.getByTestId('video-report')).toBeVisible()
      await page.getByTestId('video-retry').click()
    }
    const clip = page.getByRole('button', { name: 'End local clip' })
    await expect(clip).toHaveAttribute('data-video', id)
    await expect(clip).toHaveAttribute('data-start', first ? '13' : '0')
    await clip.click()
    await page.getByTestId('video-close').click()
  }
  expect((await watched).status()).toBe(200)
}

export async function finishCourse(page: Page, title: string, lessonCount: number, afterJoining?: () => Promise<void>) {
  const spoken = await useLocalSpeech(page, 'success')
  await externalPlayer(page)
  const courseId = Number(
    fixtureSql(
      `SELECT id FROM course_packages WHERE title='${title.replaceAll("'", "''")}' AND content_status='PUBLISHED'`,
    ),
  )
  expect(courseId).toBeGreaterThan(0)
  const lessons = readFixture<{ id: number; url: string; strokes: number }>(`
    SELECT HEX(JSON_OBJECT('id',l.id,'url',v.external_video_url,'strokes',CHAR_LENGTH(t.target_character)))
    FROM lessons l JOIN learning_modules m ON m.id=l.module_id JOIN recorded_lesson_videos v ON v.lesson_id=l.id AND v.active
    JOIN tracing_exercises t ON t.lesson_id=l.id AND t.content_status='PUBLISHED'
    WHERE m.course_package_id=${courseId} AND l.content_status='PUBLISHED' ORDER BY m.sort_order,l.unit_position`)
  expect(lessons).toHaveLength(lessonCount)
  const phrases = readFixture<{ lesson: number; word: string }>(`
    SELECT HEX(JSON_OBJECT('lesson',p.lesson_id,'word',p.chinese)) FROM lesson_key_phrases p
    JOIN lessons l ON l.id=p.lesson_id JOIN learning_modules m ON m.id=l.module_id
    WHERE m.course_package_id=${courseId} ORDER BY p.lesson_id,p.sort_order`)
  const matching = readFixture<{ lesson: number; word: string; answer: string }>(`
    SELECT HEX(JSON_OBJECT('lesson',g.lesson_id,'word',i.left_text,'answer',i.right_text))
    FROM matching_games g JOIN matching_game_items i ON i.matching_game_id=g.id
    JOIN lessons l ON l.id=g.lesson_id JOIN learning_modules m ON m.id=l.module_id
    WHERE m.course_package_id=${courseId} AND g.content_status='PUBLISHED' AND l.content_status='PUBLISHED'`)
  const answers = readFixture<QuestionKey>(`
    SELECT HEX(JSON_OBJECT('lesson',q.lesson_id,'option',o.id,'answer',a.correct_answer_text,
      'other',(SELECT MIN(x.id) FROM quiz_options x WHERE x.question_id=a.id AND NOT x.correct_option)))
    FROM quizzes q JOIN quiz_questions a ON a.quiz_id=q.id LEFT JOIN quiz_options o ON o.question_id=a.id AND o.correct_option
    JOIN lessons l ON l.id=q.lesson_id JOIN learning_modules m ON m.id=l.module_id
    WHERE m.course_package_id=${courseId} AND l.content_status='PUBLISHED' AND q.content_status='PUBLISHED' ORDER BY q.id,a.sort_order`)
  const course = '/student/classes/' + courseId
  const learner = await registerStudent(page, 'Course Learner', 'course' + courseId)
  const student = Number(
    fixtureSql(`SELECT s.id FROM student_profiles s JOIN users u ON s.user_id=u.id WHERE u.email='${learner.email}'`),
  )
  expect(student).toBeGreaterThan(0)
  await page.goto(course)
  await expect(page.locator('h1')).toHaveText(title)
  await page.getByTestId('join-class').click()
  await expect(page).toHaveURL('/student/classes')
  if (afterJoining) {
    await afterJoining()
    await page.goto('/student/classes')
  }
  await page
    .locator('a[href="' + course + '"]')
    .first()
    .click()
  const badgeCount = () =>
    Number(
      fixtureSql(
        `SELECT COUNT(*) FROM student_badges sb JOIN badges b ON b.id=sb.badge_id WHERE student_id=${student} AND b.name='Quiz Star'`,
      ),
    )
  for (const [i, { id: lesson, url, strokes }] of lessons.entries()) {
    await page.getByTestId('continue-class').click()
    await expect(page).toHaveURL(course + '/lessons/' + lesson)
    await watch(page, lesson, url, i === 0)
    const words = phrases.filter((p) => p.lesson === lesson).map((p) => p.word)
    expect(words.length).toBeGreaterThan(0)
    await expect(page.locator('.key-phrase-chinese')).toHaveText(words)
    for (const [offset, word] of words.entries()) {
      const prior = spoken.length
      await page.locator('.key-phrase-listen').nth(offset).click()
      await expect.poll(() => spoken[prior]).toBe(word)
    }
    await page.getByTestId('lesson-next').click()
    await expect(page).toHaveURL(/\/activities\/flashcards\//)
    const count = Number(
      (await page.locator('.class-flashcard-stack .class-player-count').innerText()).split(' ').at(-1),
    )
    expect(count).toBeGreaterThan(0)
    for (let card = 1; card <= count; card++) {
      await page.getByRole('button', { name: /Show meaning$/ }).click()
      await page.getByTestId(card === count ? 'activity-finish' : 'flashcard-next').click()
    }
    await expect(page.getByTestId('activity-done')).toBeVisible()
    await page.locator('a[href*="/activities/tracing/"]').click()
    for (let c = 0; c < strokes; c++) {
      const finish = page.getByTestId('activity-finish')
      await expect(finish).toHaveAttribute('aria-disabled', 'true')
      await drawClassStroke(page)
      await finish.click()
    }
    await expect(page.getByTestId('activity-done')).toBeVisible()
    await page.locator('a[href*="/activities/matching/"]').click()
    const pairs = matching.filter((row) => row.lesson === lesson)
    expect(pairs.length).toBeGreaterThan(0)
    await expect(page.locator('.class-matching-chinese')).toHaveCount(pairs.length)
    for (const pair of pairs) {
      await page
        .locator('.class-matching-chinese')
        .and(page.getByText(pair.word, { exact: true }))
        .click()
      await page
        .locator('.class-matching-meaning')
        .filter({ hasText: new RegExp('^' + pair.answer.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') })
        .click()
    }
    await page.getByTestId('finish-lesson').click()
    await page.getByTestId('lesson-next').click()
    const questions = answers.filter((row) => row.lesson === lesson)
    if (title === 'Mandarin for Campus Life' && i === 0) {
      for (const hits of [3, 4]) {
        await quiz(page, questions, hits)
        expect(badgeCount()).toBe(hits === 3 ? 0 : 1)
        await page.getByTestId('quiz-start').click()
      }
    }
    await quiz(page, questions, 5)
    await expect(page.getByTestId('lesson-next')).toHaveAttribute('href', course)
    await page.getByTestId('lesson-next').click()
    await expect(page.locator('.student-class-unit a').filter({ hasText: 'Completed' })).toHaveCount(i + 1)
    process.stdout.write(
      'COURSE_AUDIT ' +
        [lesson, count, strokes, pairs.length, questions.length, i + 1, courseId, words.length].join(' ') +
        '\n',
    )
  }
  await page.reload()
  await expect(page.getByTestId('continue-class')).toHaveCount(0)
  await expect(page.getByTestId('class-next')).toContainText('You finished every lesson of this class')
  await expect(page.getByRole('main')).toContainText(lessonCount + ' of ' + lessonCount + ' lessons done')
  expect(badgeCount()).toBe(1)
  expect(
    fixtureSql(`SELECT total_points,
    (SELECT COUNT(*) FROM class_activity_completions WHERE student_id=s.id),
    (SELECT COUNT(*) FROM lesson_progress WHERE student_id=s.id AND completed),
    (SELECT COUNT(*) FROM video_progress WHERE student_id=s.id AND completed),
    (SELECT COUNT(*) FROM quiz_attempts WHERE student_id=s.id AND submitted AND score=max_score)
    FROM student_profiles s WHERE id=${student}`).trim(),
  ).toBe([0, lessonCount * 3, lessonCount, lessonCount, lessonCount].join('\t'))
  return { learner, course, firstLesson: course + '/lessons/' + requireFixture(lessons[0], 'first class lesson').id }
}
