import path from '../../../backend/src/main/resources/courses/path-v2.json'
export const models = path.flatMap((unit) => unit.lessons)
export const modelByTitle = new Map(models.map((item) => [item.title, item]))
