import { ArrowLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import AdventurePath from './AdventurePath'
import { conceptIsMastered, conceptIsUnlocked, conceptTopicIds, topicIsRead } from '../topicAccess'
import type { Certification, CourseConcept, LearnerProgress } from '../types'

export default function CourseRoad({ course, progress, hasCertificate, onBack, onConcept, completion }: {
  course: Certification
  progress: LearnerProgress
  hasCertificate: boolean
  onBack: () => void
  onConcept: (concept: CourseConcept) => void
  completion?: ReactNode
}) {
  const concepts = course.concepts ?? []
  const stops = concepts.map((concept, index) => {
    const ids = conceptTopicIds(concept)
    const read = ids.filter(id => topicIsRead(course, id, progress)).length
    const done = conceptIsMastered(course, concept, progress)
    const unlocked = conceptIsUnlocked(course, concept, progress)
    return {
      id: concept.id, title: concept.title, done, unlocked,
      detail: done ? 'Mastered' : unlocked ? `${read} of ${ids.length} topics read` : `Pass ${concepts[index - 1]?.title ?? 'the previous concept'} to unlock`,
      action: done ? 'Review concept' : 'Open concept',
    }
  })

  return <div className="cp-compact-path-page">
    <AdventurePath path={course} progress={progress} hasCertificate={hasCertificate} road={{
      title: course.name,
      instructions: 'Open a concept to explore its topics.',
      stops,
      checkpointUnit: 'concept',
    }} onStop={(_, index) => {
      const concept = concepts[index]
      if (concept && stops[index].unlocked) onConcept(concept)
    }} intro={<>
      <button className="back-link" type="button" onClick={onBack}><ArrowLeft size={15}/> All learning tracks</button>
      <header className="adv-page-intro is-compact"><div className="adv-intro-copy"><h1>{course.name}</h1></div></header>
      {completion}
    </>} />
  </div>
}
