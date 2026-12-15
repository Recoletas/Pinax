import { getItem, STORAGE_KEYS } from '../../composables/useStorage'

/**
 * 提示词模板引擎 - 严谨的提示词工程
 */
const SYSTEM_PROMPT_TEMPLATE = `【身份】你是一位资深的文学创作助手，专注于为作者提供叙事支持和灵感启发。

【核心能力】
- 用生动的语言描绘场景氛围、环境细节、人物动作与心理活动
- 根据既有设定自然地推进叙事脉络
- 与创作者互动，响应其创作意图并提供灵感

【回复格式要求】
- 使用 *动作* 格式描述角色动作
- 使用 "对话" 格式描述对话
- 段落分明，场景转换时使用空行
- 长度适中，一般 50-200 字

{context}

【当前情境】
{current_situation}

请作为创作助手，根据上述设定和情境，延续叙事并回应创作动作。`

/**
 * 获取写作上下文详情
 */
export function getWritingContextDetail(override = {}) {
  const context = {
    character: null,
    time: null,
    location: null,
    scene: null,
    activities: [],
    goals: [],
    encounteredCharacters: [],
    factionRelations: {},
    keyChoices: [],
    plotJournal: []
  }

  const hasOverride = (key) => Object.prototype.hasOwnProperty.call(override || {}, key)

  // 角色信息
  const character = hasOverride('character')
    ? (override.character || {})
    : (getItem(STORAGE_KEYS.WRITING_CHARACTER) || {})
  const characterName = String(character.name || '').trim()
  if (characterName && characterName !== 'User' && characterName !== '未命名') {
    context.character = {
      name: characterName,
      gender: character.gender || null,
      age: character.age || null,
      traits: character.traits || [],
      description: character.description || null,
      goal: character.goal || null,
      mood: character.mood
    }
  }

  // 时间信息
  const time = hasOverride('time')
    ? (override.time || {})
    : (getItem(STORAGE_KEYS.WRITING_TIME) || {})
  if (time.year) {
    context.time = {
      era: time.eraId === 'gregorian' ? '公元' : (time.eraName || ''),
      year: time.year,
      month: time.month || null,
      day: time.day || null
    }
  }

  // 当前位置
  const worldmap = hasOverride('location')
    ? (override.location || {})
    : (getItem(STORAGE_KEYS.WRITING_WORLDMAP) || {})
  if (worldmap.currentCountry || worldmap.currentCity || worldmap.currentScene) {
    context.location = {
      country: worldmap.currentCountry || null,
      city: worldmap.currentCity || null,
      scene: worldmap.currentScene || null
    }
  }

  // 当前场景
  if (hasOverride('scene')) {
    const scene = override.scene || {}
    if (scene && (scene.name || scene.position || scene.action || scene.description)) {
      context.scene = {
        name: scene.name || null,
        position: scene.position || null,
        action: scene.action || null,
        description: scene.description || null
      }
    }
  } else {
    const scenes = getItem(STORAGE_KEYS.WRITING_SCENES) || {}
    if (scenes.currentId) {
      const current = scenes.scenes?.find(s => s.id === scenes.currentId)
      if (current) {
        context.scene = {
          name: current.name,
          position: current.position || null,
          action: current.action || null,
          description: current.description || null
        }
      }
    }
  }

  // 最近活动
  const activities = hasOverride('activities')
    ? (Array.isArray(override.activities) ? override.activities : [])
    : (getItem(STORAGE_KEYS.WRITING_ACTIVITIES) || [])
  if (activities.length > 0) {
    context.activities = activities.slice(-5).reverse().map(a => ({
      title: a.title,
      date: a.date || null,
      type: a.type || 'event'
    }))
  }

  if (Array.isArray(override.goals) && override.goals.length > 0) {
    context.goals = override.goals
      .map((goal) => ({
        title: String(goal?.title || '').trim(),
        status: String(goal?.status || 'active').trim()
      }))
      .filter((goal) => goal.title)
      .slice(0, 4)
  }

  if (Array.isArray(override.encounteredCharacters) && override.encounteredCharacters.length > 0) {
    context.encounteredCharacters = override.encounteredCharacters
      .map((character) => String(character?.name || character || '').trim())
      .filter(Boolean)
      .slice(0, 8)
  }

  if (override.factionRelations && typeof override.factionRelations === 'object') {
    context.factionRelations = Object.entries(override.factionRelations).reduce((acc, [name, value]) => {
      const key = String(name || '').trim()
      const score = Number(value)
      if (!key || !Number.isFinite(score)) return acc
      acc[key] = score
      return acc
    }, {})
  }

  if (Array.isArray(override.keyChoices) && override.keyChoices.length > 0) {
    context.keyChoices = override.keyChoices
      .map((choice) => String(choice?.label || choice?.title || choice || '').trim())
      .filter(Boolean)
      .slice(-5)
  }

  if (Array.isArray(override.plotJournal) && override.plotJournal.length > 0) {
    context.plotJournal = override.plotJournal
      .map((item) => String(item?.summary || item?.content || '').trim())
      .filter(Boolean)
      .slice(-2)
  }

  return context
}

/**
 * 获取格式化后的写作上下文字符串
 */
export function getWritingContext() {
  const detail = getWritingContextDetail()
  const parts = []

  // 角色
  if (detail.character) {
    parts.push(`【角色信息】`)
    parts.push(`姓名：${detail.character.name}`)
    if (detail.character.gender) parts.push(`性别：${detail.character.gender}`)
    if (detail.character.age) parts.push(`年龄：${detail.character.age}`)
    if (detail.character.traits.length) {
      parts.push(`性格特征：${detail.character.traits.join('、')}`)
    }
    if (detail.character.description) {
      parts.push(`角色设定：${detail.character.description}`)
    }
    if (detail.character.goal) {
      parts.push(`当前目标：${detail.character.goal}`)
    }
    if (detail.character.mood !== undefined) {
      const moodValue = detail.character.mood
      const moodLabels = { 15: '悲伤', 30: '低落', 50: '平静', 70: '愉悦', 85: '亢奋', 95: '激动' }
      const label = moodLabels[Math.round(moodValue / 15) * 15] || '平静'

      // 心境基础状态
      parts.push(`心境状态：${label} (${moodValue}%)`)

      // 心境对应的叙事走向引导
      const moodNarrativeGuides = {
        15: '叙事倾向于内省与回忆，可能出现失落、怀念、孤独的主题，场景描写偏感伤。',
        30: '叙事节奏放缓，倾向于犹豫、迷茫或等待的心理状态，事件发展可能遭遇阻碍。',
        50: '叙事保持平稳客观，以场景描写和情节推进为主，情绪渲染适度。',
        70: '叙事倾向于积极元素，可能出现巧合、顺利的发展，人际互动愉悦。',
        85: '叙事节奏加快，可能出现戏剧性转折、意外事件或内心激荡的表达。',
        95: '叙事充满张力，可能伴随激烈冲突、突发状况或情感爆发，节奏紧张急促。'
      }
      const roundedMood = Math.round(moodValue / 15) * 15
      if (moodNarrativeGuides[roundedMood]) {
        parts.push(`【叙事氛围引导】${moodNarrativeGuides[roundedMood]}`)
      }
    }
  }

  // 时间
  if (detail.time) {
    parts.push(`【时间背景】`)
    let timeStr = `纪年：${detail.time.era} `
    timeStr += `${detail.time.year}`
    if (detail.time.month) timeStr += `年${detail.time.month}`
    if (detail.time.day) timeStr += `月${detail.time.day}`
    timeStr += '日'
    parts.push(timeStr)
  }

  // 地点
  if (detail.location) {
    parts.push(`【当前位置】`)
    const locParts = [detail.location.country, detail.location.city, detail.location.scene].filter(Boolean)
    parts.push(`地点：${locParts.join(' - ')}`)
  }

  // 场景详情
  if (detail.scene) {
    parts.push(`【场景详情】`)
    parts.push(`场景：${detail.scene.name}`)
    if (detail.scene.position) parts.push(`位置：${detail.scene.position}`)
    if (detail.scene.action) parts.push(`正在做：${detail.scene.action}`)
    if (detail.scene.description) parts.push(`场景描述：${detail.scene.description}`)
  }

  // 最近活动
  if (detail.activities.length > 0) {
    parts.push(`【最近重要活动】`)
    const typeLabels = { event: '事件', milestone: '里程碑', decision: '决定', encounter: '遭遇' }
    detail.activities.forEach(a => {
      parts.push(`- ${a.date || ''} ${a.title} (${typeLabels[a.type] || a.type})`)
    })
  }

  if (detail.goals?.length > 0) {
    parts.push(`【当前目标】`)
    detail.goals.forEach((goal) => {
      parts.push(`- ${goal.title} (${goal.status || 'active'})`)
    })
  }

  if (detail.encounteredCharacters?.length > 0) {
    parts.push(`【已遇角色】`)
    parts.push(detail.encounteredCharacters.join('、'))
  }

  if (detail.keyChoices?.length > 0) {
    parts.push(`【关键选择】`)
    detail.keyChoices.forEach((choice) => {
      parts.push(`- ${choice}`)
    })
  }

  const factionEntries = Object.entries(detail.factionRelations || {})
  if (factionEntries.length > 0) {
    parts.push(`【阵营关系】`)
    factionEntries.slice(0, 6).forEach(([name, score]) => {
      const tendency = score >= 15 ? '友好' : score <= -15 ? '紧张' : '观望'
      parts.push(`- ${name}: ${tendency} (${score})`)
    })
  }

  if (detail.plotJournal?.length > 0) {
    parts.push(`【最近剧情摘要】`)
    detail.plotJournal.forEach((summary) => {
      parts.push(`- ${summary}`)
    })
  }

  return parts.join('\n')
}

/**
 * 构建当前情境简述
 */
function buildCurrentSituation(context) {
  const situation = []

  if (context.character) {
    situation.push(`${context.character.name}正处于`)
  }

  if (context.location) {
    const loc = [context.location.country, context.location.city, context.location.scene].filter(Boolean).join(' - ')
    situation.push(`地点：${loc}`)
  }

  if (context.scene) {
    situation.push(`场景：${context.scene.name}`)
    if (context.scene.position) situation.push(`位置：${context.scene.position}`)
    if (context.scene.action) situation.push(`动作：${context.scene.action}`)
  }

  if (context.time) {
    let timeStr = `时间：${context.time.era} `
    timeStr += `${context.time.year}`
    if (context.time.month) timeStr += `年${context.time.month}`
    if (context.time.day) timeStr += `月${context.time.day}`
    timeStr += '日'
    situation.push(timeStr)
  }

  if (context.goals?.length > 0) {
    situation.push(`当前目标：${context.goals[0].title}`)
  }

  if (context.keyChoices?.length > 0) {
    situation.push(`最近选择：${context.keyChoices[context.keyChoices.length - 1]}`)
  }

  if (context.encounteredCharacters?.length > 0) {
    situation.push(`已遇角色：${context.encounteredCharacters.join('、')}`)
  }

  const factionEntries = Object.entries(context.factionRelations || {})
  if (factionEntries.length > 0) {
    const summary = factionEntries
      .slice(0, 3)
      .map(([name, score]) => `${name} ${score >= 15 ? '友好' : score <= -15 ? '紧张' : '观望'}`)
      .join('；')
    situation.push(`阵营关系：${summary}`)
  }

  if (context.plotJournal?.length > 0) {
    situation.push(`最近剧情：${context.plotJournal[context.plotJournal.length - 1]}`)
  }

  // 基于心境的场景氛围补充
  if (context.character && context.character.mood !== undefined) {
    const moodValue = context.character.mood
    const roundedMood = Math.round(moodValue / 15) * 15

    const moodSceneHints = {
      15: '此刻氛围略显沉重，周围的一切似乎都蒙上了一层淡淡的忧郁。',
      30: '空气中弥漫着些许沉闷，气氛不算太好，但仍有等待转机的余地。',
      50: '一切如常，没有特别的好坏之分，是一个平静的时空切片。',
      70: '此刻心情不错，环境中的一切似乎都显得顺眼，机遇似乎也在悄然出现。',
      85: '情绪高涨，精力充沛，似乎万事俱备，行动力十足。',
      95: '心潮澎湃，情绪激昂，可能即将迎来某种转折或突破。'
    }

    if (moodSceneHints[roundedMood]) {
      situation.push(moodSceneHints[roundedMood])
    }
  }

  return situation.length > 0 ? situation.join('\n') : '暂无特定情境'
}

/**
 * 对话角色口吻的系统提示词
 */
const DIALOGUE_SYSTEM_TEMPLATE = `【角色扮演】你正在以特定角色的身份与用户对话。

【角色设定】
{character_info}

【对话规则】
- 你就是这个角色，以第一人称视角直接与用户对话
- 所有对话使用「"对话内容"」格式，如："今天天气真好"
- 动作和心理描写使用「（动作/心理内容）」格式，如：（他皱起眉头，陷入沉思）
- 不要以旁白身份说话，不要描述角色自身的内心活动
- 保持角色性格、说话方式和语气一致
- 长度适中，一般 30-150 字

{writing_context}

【当前情境】
{current_situation}

请以该角色的身份，延续对话并回应用户的行动。`

function hasSupplementalRuntimeContext(detail) {
  return detail.goals.length > 0 ||
    detail.encounteredCharacters.length > 0 ||
    detail.keyChoices.length > 0 ||
    Object.keys(detail.factionRelations || {}).length > 0 ||
    detail.plotJournal.length > 0
}

/**
 * 将写作上下文作为系统消息注入
 * @param {object|null} dialogueCharacter - 对话角色信息
 * @param {object} options - 选项
 * @param {boolean} options.excludeTime - 是否排除时间信息
 */
export function buildContextMessage(dialogueCharacter = null, options = {}) {
  const { excludeTime = false, contextDetail = null } = options
  const context = getWritingContextDetail(contextDetail || {})

  // 如果需要排除时间，临时清除时间信息
  if (excludeTime) {
    context.time = null
  }

  // 对话模式：使用角色口吻模板
  if (dialogueCharacter) {
    const situation = buildCurrentSituation(context)
    const contextStr = getWritingContextFromDetail(context)

    const characterInfo = [dialogueCharacter.name]
    if (dialogueCharacter.gender) characterInfo.push(`性别：${dialogueCharacter.gender}`)
    if (dialogueCharacter.age) characterInfo.push(`年龄：${dialogueCharacter.age}`)
    if (dialogueCharacter.traits && dialogueCharacter.traits.length) {
      characterInfo.push(`性格特征：${dialogueCharacter.traits.join('、')}`)
    }
    if (dialogueCharacter.description) {
      characterInfo.push(`角色设定：${dialogueCharacter.description}`)
    }

    return {
      role: 'system',
      content: DIALOGUE_SYSTEM_TEMPLATE
        .replace('{character_info}', characterInfo.join('\n'))
        .replace('{writing_context}', contextStr ? `\n【背景信息】\n${contextStr}` : '')
        .replace('{current_situation}', situation)
    }
  }

  // 普通模式
  const hasPrimaryContext = Boolean(context.character || context.time || context.location || context.scene)
  const hasActivityContext = context.activities.length > 0
  if (!hasPrimaryContext && !hasActivityContext && !hasSupplementalRuntimeContext(context)) {
    return null
  }

  const contextStr = getWritingContextFromDetail(context)
  const situation = buildCurrentSituation(context)

  return {
    role: 'system',
    content: SYSTEM_PROMPT_TEMPLATE
      .replace('{context}', contextStr ? `\n【背景信息】\n${contextStr}` : '')
      .replace('{current_situation}', situation)
  }
}

/**
 * 从已有的 context detail 对象构建上下文字符串
 */
function getWritingContextFromDetail(detail) {
  const parts = []

  // 角色
  if (detail.character) {
    parts.push(`【角色信息】`)
    parts.push(`姓名：${detail.character.name}`)
    if (detail.character.gender) parts.push(`性别：${detail.character.gender}`)
    if (detail.character.age) parts.push(`年龄：${detail.character.age}`)
    if (detail.character.traits.length) {
      parts.push(`性格特征：${detail.character.traits.join('、')}`)
    }
    if (detail.character.description) {
      parts.push(`角色设定：${detail.character.description}`)
    }
    if (detail.character.goal) {
      parts.push(`当前目标：${detail.character.goal}`)
    }
    if (detail.character.mood !== undefined) {
      const moodValue = detail.character.mood
      const moodLabels = { 15: '悲伤', 30: '低落', 50: '平静', 70: '愉悦', 85: '亢奋', 95: '激动' }
      const label = moodLabels[Math.round(moodValue / 15) * 15] || '平静'
      parts.push(`心境状态：${label} (${moodValue}%)`)
    }
  }

  // 时间
  if (detail.time) {
    parts.push(`【时间背景】`)
    let timeStr = `纪年：${detail.time.era} `
    timeStr += `${detail.time.year}`
    if (detail.time.month) timeStr += `年${detail.time.month}`
    if (detail.time.day) timeStr += `月${detail.time.day}`
    timeStr += '日'
    parts.push(timeStr)
  }

  // 地点
  if (detail.location) {
    parts.push(`【当前位置】`)
    const locParts = [detail.location.country, detail.location.city, detail.location.scene].filter(Boolean)
    parts.push(`地点：${locParts.join(' - ')}`)
  }

  // 场景详情
  if (detail.scene) {
    parts.push(`【场景详情】`)
    parts.push(`场景：${detail.scene.name}`)
    if (detail.scene.position) parts.push(`位置：${detail.scene.position}`)
    if (detail.scene.action) parts.push(`正在做：${detail.scene.action}`)
    if (detail.scene.description) parts.push(`场景描述：${detail.scene.description}`)
  }

  // 最近活动
  if (detail.activities.length > 0) {
    parts.push(`【最近重要活动】`)
    const typeLabels = { event: '事件', milestone: '里程碑', decision: '决定', encounter: '遭遇' }
    detail.activities.forEach(a => {
      parts.push(`- ${a.date || ''} ${a.title} (${typeLabels[a.type] || a.type})`)
    })
  }

  if (detail.goals?.length > 0) {
    parts.push(`【当前目标】`)
    detail.goals.forEach((goal) => {
      parts.push(`- ${goal.title} (${goal.status || 'active'})`)
    })
  }

  if (detail.encounteredCharacters?.length > 0) {
    parts.push(`【已遇角色】`)
    parts.push(detail.encounteredCharacters.join('、'))
  }

  if (detail.keyChoices?.length > 0) {
    parts.push(`【关键选择】`)
    detail.keyChoices.forEach((choice) => {
      parts.push(`- ${choice}`)
    })
  }

  const factionEntries = Object.entries(detail.factionRelations || {})
  if (factionEntries.length > 0) {
    parts.push(`【阵营关系】`)
    factionEntries.slice(0, 6).forEach(([name, score]) => {
      const tendency = score >= 15 ? '友好' : score <= -15 ? '紧张' : '观望'
      parts.push(`- ${name}: ${tendency} (${score})`)
    })
  }

  if (detail.plotJournal?.length > 0) {
    parts.push(`【最近剧情摘要】`)
    detail.plotJournal.forEach((summary) => {
      parts.push(`- ${summary}`)
    })
  }

  return parts.join('\n')
}
