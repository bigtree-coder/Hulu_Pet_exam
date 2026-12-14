import { WEEKS } from '../lib/plan'

/** 12 周计划里的标准主题名，与内置词表一致 */
export const TOPICS: { week: number; name: string; zh: string; aliases: string[] }[] = [
  { week: 1, name: 'daily life & school', zh: '日常生活、学校', aliases: ['daily', 'life', 'school', 'routine', 'classroom', 'education', '日常', '学校', '生活', '校园', '教育'] },
  { week: 2, name: 'food & shopping', zh: '食物、购物', aliases: ['food', 'drink', 'shopping', 'shop', 'cooking', 'meal', 'restaurant', 'money', '食物', '饮食', '购物', '食品', '餐', '烹饪'] },
  { week: 3, name: 'sports & hobbies', zh: '运动、爱好', aliases: ['sport', 'sports', 'hobby', 'hobbies', 'leisure', 'free time', 'game', 'games', '运动', '爱好', '体育', '休闲'] },
  { week: 4, name: 'travel & transport', zh: '旅行、交通', aliases: ['travel', 'transport', 'holiday', 'holidays', 'trip', 'tourism', 'vehicle', '旅行', '交通', '旅游', '度假'] },
  { week: 5, name: 'nature, weather & animals', zh: '自然、天气、动物', aliases: ['nature', 'weather', 'animal', 'animals', 'environment', 'plant', 'plants', '自然', '天气', '动物', '环境', '植物'] },
  { week: 6, name: 'entertainment & media', zh: '娱乐、媒体', aliases: ['entertainment', 'media', 'film', 'films', 'tv', 'music', 'cinema', 'internet', '娱乐', '媒体', '电影', '音乐'] },
  { week: 7, name: 'health, body & feelings', zh: '健康、身体、感受', aliases: ['health', 'body', 'feeling', 'feelings', 'emotion', 'emotions', 'medicine', 'illness', '健康', '身体', '感受', '情绪', '疾病'] },
  { week: 8, name: 'work & technology', zh: '工作、科技', aliases: ['work', 'job', 'jobs', 'technology', 'tech', 'science', 'computer', 'computers', '工作', '科技', '职业', '技术', '科学'] },
  { week: 9, name: 'home & town', zh: '家和城镇', aliases: ['home', 'house', 'town', 'city', 'places', 'buildings', 'furniture', '家', '城镇', '房屋', '城市', '家具'] },
  { week: 10, name: 'clothes & people', zh: '衣服、人物', aliases: ['clothes', 'clothing', 'fashion', 'people', 'appearance', 'personality', 'family', '衣服', '服装', '人物', '外貌', '性格'] },
  { week: 11, name: 'language & communication', zh: '语言、交流', aliases: ['language', 'communication', 'grammar', '语言', '交流', '沟通', '语法'] },
  { week: 12, name: 'linking & time words', zh: '连接词、时间词', aliases: ['linking', 'connectors', 'connector', 'conjunctions', 'time words', 'time', '连接词', '时间'] },
]

if (TOPICS.length !== WEEKS.length) throw new Error('TOPICS must match the 12-week plan')

export const topicOfWeek = (week: number) => TOPICS[week - 1]

const hasCjk = (s: string) => /[㐀-鿿]/.test(s)

/**
 * 把任意主题写法归到 12 个标准主题之一；认不出返回 undefined。
 * 英文按整词匹配，中文按包含匹配，命中最多的胜出。
 */
export function classifyTopic(text: string): (typeof TOPICS)[number] | undefined {
  const t = text.trim().toLowerCase()
  if (!t) return undefined
  const exact = TOPICS.find((x) => x.name === t)
  if (exact) return exact
  let best: (typeof TOPICS)[number] | undefined
  let bestScore = 0
  for (const topic of TOPICS) {
    let score = 0
    for (const a of topic.aliases) {
      const hit = hasCjk(a) ? t.includes(a) : new RegExp(`(^|[^a-z])${a.replace(/ /g, '\\s+')}([^a-z]|$)`).test(t)
      if (hit) score++
    }
    if (score > bestScore) { best = topic; bestScore = score }
  }
  return best
}
