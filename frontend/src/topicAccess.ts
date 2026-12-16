import type { Certification, CourseConcept, LearnerProgress } from './types'

export const conceptTopicIds = (concept: CourseConcept) => concept.sections.flatMap(section => section.topic_ids)

export const conceptForTopic = (course: Certification, topicId: string) =>
  course.concepts?.find(concept => conceptTopicIds(concept).includes(topicId))

export const topicIsMastered = (course: Certification, topicId: string, progress: LearnerProgress) =>
  progress.topicStatus[`${course.id}:${topicId}`] === 'Mastered'

export const topicIsRead = (course: Certification, topicId: string, progress: LearnerProgress) =>
  topicIsMastered(course, topicId, progress) || (progress.readTopics ?? []).includes(`${course.id}:${topicId}`)

export const conceptIsMastered = (course: Certification, concept: CourseConcept, progress: LearnerProgress) =>
  conceptTopicIds(concept).every(id => topicIsMastered(course, id, progress))

export function conceptIsUnlocked(course: Certification, concept: CourseConcept, progress: LearnerProgress) {
  const index = course.concepts?.findIndex(item => item.id === concept.id) ?? -1
  return index >= 0 && (conceptIsMastered(course, concept, progress) ||
    course.concepts!.slice(0, index).every(item => conceptIsMastered(course, item, progress)))
}

export function sectionIsMastered(course: Certification, section: CourseConcept['sections'][number], progress: LearnerProgress) {
  return section.topic_ids.length > 0 && section.topic_ids.every(id => topicIsMastered(course, id, progress))
}

export function sectionIsUnlocked(
  course: Certification, concept: CourseConcept, section: CourseConcept['sections'][number], progress: LearnerProgress,
) {
  const index = concept.sections.indexOf(section)
  return index >= 0 && conceptIsUnlocked(course, concept, progress) &&
    (sectionIsMastered(course, section, progress) ||
      concept.sections.slice(0, index).every(item => sectionIsMastered(course, item, progress)))
}

export function topicIsUnlocked(
  course: Certification,
  topicId: string,
  progress: LearnerProgress,
) {
  const index = course.topics.findIndex((topic) => topic.id === topicId)
  if (index < 0) return false
  if (topicIsMastered(course, topicId, progress)) return true
  const concept = conceptForTopic(course, topicId)
  const section = concept?.sections.find(item => item.topic_ids.includes(topicId))
  if (concept && section) return sectionIsUnlocked(course, concept, section, progress)
  return course.topics
    .slice(0, index)
    .every(topic => topicIsMastered(course, topic.id, progress))
}
