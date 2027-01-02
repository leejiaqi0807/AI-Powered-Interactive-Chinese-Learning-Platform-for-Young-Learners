// Native classes include an introductory vocabulary panel even while the linked unit is locked.
const scenarios = new Set([
  'Campus greetings and introductions · 校园初遇',
  'University registration and orientation · 大学新生报到',
  'Campus life and student societies · 食堂与社团',
  'At the library · finding and borrowing books · 图书馆借书',
  'Study rooms and library renewals · 自习室与续借',
  'Ordering food at the campus canteen · 食堂点餐',
  'Dining out and fixing a wrong order · 餐厅用餐与核单',
  'Directions and public transport · 问路与搭车',
  'Airport changes and hotel check-in · 机场与酒店',
  'Shopping and comparing prices · 购物与价格',
  'Everyday services and refunds · 生活服务与退换',
  'Visiting friends and family · 做客和邀约',
  'Roommates and shared spaces · 室友生活',
  'First week at work and taking messages · 入职与留言',
  'Internship interviews and project delivery · 求职面试与交付',
  'Sports, volunteering and cultural visits · 志愿活动与文化',
  'Interviews, news and public discussion · 采访与新闻',
  'Thesis writing and project defence · 论文与答辩',
  'Classroom talk and student projects · 课堂中文',
  'From clubs to the careers fair · 社团与职业展',
  'Reading signs and planning an outing · 出游与读标志',
  'Film, media and community stories · 影视与社区故事',
  'First date · invitations and boundaries · 约会与礼貌回应',
  'Restaurant service · taking orders · 餐厅服务员接单',
  'At the clinic · bookings and follow-up · 诊所挂号与复诊',
  'Renting an apartment and repairs · 租房与报修',
  'Travel disruptions and getting help · 出行求助',
])
export function hasPrimer(title: string | undefined) {
  return !!title && scenarios.has(title)
}
