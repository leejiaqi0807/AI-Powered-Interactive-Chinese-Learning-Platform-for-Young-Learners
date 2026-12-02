import campus from '@/assets/class-library.webp'
import market from '@/assets/class-market.webp'
import travel from '@/assets/progress-travel-map.webp'
import landscape from '@/assets/learn-landscape.webp'
import notebook from '@/assets/class-notebook.webp'
import greeting from '@/assets/class-greeting-notebook.webp'
import workplace from '@/assets/class-workplace.webp'
import cinema from '@/assets/class-cinema.webp'

// The class title is shared by catalogue, lesson and authoring responses, including draft classes.
const themes = [
  {
    words: /shopping|prices?|market|food|restaurant|购物|价格|餐厅|饮食|membeli|harga|makanan/i,
    cover: market,
    ink: '#85501e',
  },
  { words: /campus|university|study abroad|exchange|校园|大学|留学|kampus|universiti/i, cover: campus, ink: '#5f4c97' },
  { words: /travel|journey|direction|旅行|出行|问路|pelancong|perjalanan/i, cover: travel, ink: '#387160' },
  { words: /film|cinema|movie|电影|電影|filem|pawagam/i, cover: cinema, ink: '#744864' },
  { words: /festival|culture|文化|节日|budaya/i, cover: landscape, ink: '#58518a' },
  {
    words: /\bwork(?:place|ing)?\b|business|customers?|职场|工作|商务|客户|kerja|pelanggan/i,
    cover: workplace,
    ink: '#665780',
  },
  { words: /conversation|greeting|会话|对话|问候|perbualan/i, cover: greeting, ink: '#74537e' },
]

export function classCoverStyle(title: string) {
  const theme = themes.find(({ words }) => words.test(title))
  return {
    '--class-cover': `url("${theme?.cover ?? notebook}")`,
    '--course-accent': theme?.ink ?? '#61558a',
  }
}
