import type { Certification, CourseConcept, LearnerProgress, Topic } from './types'
import {
  conceptForTopic, conceptIsUnlocked, sectionIsMastered, sectionIsUnlocked, topicIsMastered, topicIsRead, topicIsUnlocked,
} from './topicAccess'

export type CourseSection = CourseConcept['sections'][number]

export type LearningPage = {
  course: Certification
  concept?: CourseConcept
  section?: CourseSection
  topic?: Topic
  view: 'course' | 'concept' | 'section' | 'topic' | 'quiz'
}

const root = '/learn/courses'
export const PUBLIC_COURSES_PATH = '/courses'
const slug = (value: string) => value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
const segment = encodeURIComponent

export function isLearningRoute(path: string) {
  return path.startsWith(`${root}/`)
}

export function publicCourseUrl(courseId: string) {
  return `${PUBLIC_COURSES_PATH}/preview/${segment(courseId)}`
}

export function publicCourseId(path: string) {
  const match = path.match(/^\/(?:courses|learn)\/preview\/([^/]+)\/?$/)
  if (!match) return
  try { return decodeURIComponent(match[1]) } catch { return }
}

export function canonicalPublicCoursePath(path: string) {
  if (path === '/learn' || path === '/learn/' || path === `${PUBLIC_COURSES_PATH}/`) {
    return PUBLIC_COURSES_PATH
  }
  const courseId = publicCourseId(path)
  return courseId === undefined ? path : publicCourseUrl(courseId)
}

export function learningPageIsUnlocked({ course, concept, section, topic }: LearningPage, progress: LearnerProgress) {
  if (topic) return topicIsUnlocked(course, topic.id, progress)
  if (concept && section) return sectionIsUnlocked(course, concept, section, progress)
  return !concept || conceptIsUnlocked(course, concept, progress)
}

function courseKey(course: Certification, catalog: Certification[]) {
  const code = slug(course.credentials?.find(credential => credential.code)?.code ?? '')
  if (code && catalog.filter(item => slug(item.credentials?.find(credential => credential.code)?.code ?? '') === code).length === 1) {
    return code
  }
  return course.id
}

function conceptKey(course: Certification, concept: CourseConcept) {
  const name = slug(concept.title)
  return name && course.concepts?.filter(item => slug(item.title) === name).length === 1 ? name : concept.id
}

function sectionKey(concept: CourseConcept, section: CourseSection) {
  const name = slug(section.title)
  if (name && concept.sections.filter(item => slug(item.title) === name).length === 1) return name
  return `_${concept.sections.indexOf(section) + 1}`
}

export function learningUrl(catalog: Certification[], page: LearningPage) {
  const { course, concept, section, topic, view } = page
  const base = `${root}/${segment(courseKey(course, catalog))}`
  const conceptUrl = concept ? `${base}/concepts/${segment(conceptKey(course, concept))}` : base
  const sectionUrl = concept && section ? `${conceptUrl}/sections/${segment(sectionKey(concept, section))}` : conceptUrl
  const topicUrl = topic ? `${sectionUrl}/topics/${segment(topic.id)}` : sectionUrl
  return view === 'quiz' ? `${topicUrl}/quiz` : topicUrl
}

export function topicPage(course: Certification, topic: Topic): LearningPage {
  const concept = conceptForTopic(course, topic.id)
  const section = concept?.sections.find(item => item.topic_ids.includes(topic.id))
  return { course, concept, section, topic, view: 'topic' }
}

type StudySection = { concept: CourseConcept; section: CourseSection }

export function studyContinuation(course: Certification, progress: LearnerProgress, selection?: StudySection) {
  const savedId = progress.lastLessonTopics?.[course.id]
  const needsReview = (id: string) => progress.topicStatus[`${course.id}:${id}`] === 'Needs review'
  if (course.concepts?.length) {
    const sections = selection ? [selection] : course.concepts.flatMap(concept =>
      concept.sections.map(section => ({ concept, section })),
    )
    const current = sections.find(({ concept, section }) =>
      !sectionIsMastered(course, section, progress) && sectionIsUnlocked(course, concept, section, progress),
    )
    if (!current) return
    const { concept, section } = current
    const topicIds = section.topic_ids
    const savedIndex = topicIds.indexOf(savedId ?? '')
    const orderedIds = savedIndex < 0 ? topicIds : [...topicIds.slice(savedIndex), ...topicIds.slice(0, savedIndex)]
    const unreadId = orderedIds.find(id => !topicIsRead(course, id, progress))
    const topic = course.topics.find(item => item.id === (unreadId ?? topicIds[topicIds.length - 1]))
    if (!topic) return
    const stage = unreadId ? 'reading' : topicIds.some(needsReview) ? 'retry' : 'quiz'
    return { page: topicPage(course, topic), topic, title: section.title || concept.title, stage }
  }
  const pending = course.topics.filter(item =>
    !topicIsMastered(course, item.id, progress) && topicIsUnlocked(course, item.id, progress),
  )
  const topic = pending.find(item => item.id === savedId) ?? pending[0]
  if (!topic) return
  const stage = needsReview(topic.id) ? 'retry' : topicIsRead(course, topic.id, progress) ? 'quiz' : 'reading'
  return { page: topicPage(course, topic), topic, title: topic.title, stage }
}

export function resolveLearningPage(path: string, catalog: Certification[]): LearningPage | undefined {
  if (!isLearningRoute(path)) return
  let parts: string[]
  try {
    parts = path.replace(/\/$/, '').slice(root.length + 1).split('/').map(decodeURIComponent)
  } catch {
    return
  }
  const [courseSlug, ...rest] = parts
  const course = catalog.find(item => item.id === courseSlug || courseKey(item, catalog) === courseSlug)
  if (!course) return
  if (!rest.length || (rest[0] === 'road' && rest.length === 1)) return { course, view: 'course' }
  if (rest[0] === 'topics' && (rest.length === 2 || (rest.length === 3 && rest[2] === 'quiz'))) {
    const topic = course.topics.find(item => item.id === rest[1])
    if (!topic || conceptForTopic(course, topic.id)) return
    return { course, topic, view: rest.length === 3 ? 'quiz' : 'topic' }
  }
  if (rest[0] !== 'concepts') return
  const concept = course.concepts?.find(item => item.id === rest[1] || conceptKey(course, item) === rest[1])
  if (!concept) return
  if (rest.length === 2) return { course, concept, view: 'concept' }
  if (rest.length === 3 && rest[2] === 'quiz') return { course, concept, view: 'concept' }
  if (rest[2] !== 'sections') return
  const section = concept.sections.find(item => sectionKey(concept, item) === rest[3])
  if (!section) return
  if (rest.length === 4) return { course, concept, section, view: 'section' }
  if (rest.length === 5 && rest[4] === 'quiz') return { course, concept, section, view: 'quiz' }
  if (rest.length === 6 && rest[4] === 'topics' && section.topic_ids.includes(rest[5])) {
    const topic = course.topics.find(item => item.id === rest[5])
    if (topic) return { course, concept, section, topic, view: 'topic' }
  }
}
