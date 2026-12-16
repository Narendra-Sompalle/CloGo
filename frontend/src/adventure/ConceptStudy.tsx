import { useId } from 'react'
import { ArrowLeft, ArrowRight, BookOpen, Check, ChevronDown, ChevronRight, Lock } from 'lucide-react'
import CourseImage from '../CourseImage'
import { courseProgress } from '../courseCompletion'
import { studyContinuation } from '../courseRoutes'
import { sectionIsMastered, sectionIsUnlocked, topicIsRead } from '../topicAccess'
import type { Certification, CourseConcept, LearnerProgress, Topic } from '../types'
import { Progress } from './ui'
import './concept-study.css'

type StudySection = CourseConcept['sections'][number]

export default function ConceptStudy({ course, concept, selectedSection, progress, hasCertificate, onNextConcept, onBack, onSelect, onTopic }: {
  course: Certification
  concept: CourseConcept
  selectedSection?: StudySection
  progress: LearnerProgress
  hasCertificate: boolean
  onNextConcept?: () => void
  onBack: () => void
  onSelect: (section: StudySection) => void
  onTopic: (topic: Topic) => void
}) {
  const id = useId()
  const topicsById = new Map(course.topics.map(topic => [topic.id, topic]))
  const sections = concept.sections.map(section => {
    const topics = section.topic_ids.flatMap(topicId => {
      const topic = topicsById.get(topicId)
      return topic ? [{ topic, read: topicIsRead(course, topic.id, progress) }] : []
    })
    return {
      section,
      title: section.title || concept.title,
      unlocked: sectionIsUnlocked(course, concept, section, progress),
      passed: sectionIsMastered(course, section, progress),
      topics,
      readCount: topics.filter(item => item.read).length,
    }
  })
  const active = sections.find(item => item.section === selectedSection && item.unlocked)
    ?? sections.find(item => item.unlocked && !item.passed)
    ?? sections.find(item => item.unlocked)
  const activeIndex = active ? sections.indexOf(active) : -1
  const continuation = active ? studyContinuation(course, progress, { concept, section: active.section }) : undefined
  const nextTopicId = continuation?.stage === 'reading' ? continuation.topic.id : undefined
  const resumeReading = !!(active && (active.readCount > 0 || active.section.topic_ids.includes(progress.lastLessonTopics?.[course.id] ?? '')))
  const { percent, topicCount, topicsRead } = courseProgress(course, progress, hasCertificate)
  const readingPercent = active?.topics.length ? Math.round(active.readCount / active.topics.length * 100) : 0
  const passedConcepts = sections.filter(item => item.passed).length

  return <section className="concept-outline" aria-labelledby={`${id}-title`}>
    <nav className="concept-outline-back" aria-label="Course navigation">
      <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} aria-hidden="true"/> Course roadmap</button>
    </nav>

    <header className="cp-featured-course concept-outline-header">
      <div className="concept-course-heading">
        <span className="cp-course-icon concept-course-icon">
          <CourseImage src={course.imageUrl} alt="" fallback={<BookOpen size={24} aria-hidden="true"/>}/>
        </span>
        <div>
          <p className="concept-course-name">{course.name}</p>
          <h1 id={`${id}-title`}>{concept.title}</h1>
        </div>
      </div>
      {(topicCount > 0 || hasCertificate) && <div className="concept-outline-progress">
        <span>Course progress</span>
        <div className="concept-progress-summary">
          <strong>{percent}% complete</strong>
          {topicCount > 0 && <small>{topicsRead} of {topicCount} topics read</small>}
        </div>
        <Progress value={percent} label={`${course.name} progress`}/>
      </div>}
    </header>

    <div className="concept-study-layout">
      <nav className="concept-study-navigation" aria-labelledby={`${id}-concepts`}>
        <div className="concept-navigation-heading">
          <h2 id={`${id}-concepts`}>Concepts</h2>
          <p>{passedConcepts} of {sections.length} complete</p>
        </div>
        <ul className="concept-navigation-list">
          {sections.map((item, index) => {
            const previous = sections[index - 1]
            const description = item.passed ? 'Complete'
              : item.unlocked ? `${item.topics.length} ${item.topics.length === 1 ? 'topic' : 'topics'}`
              : previous ? `Pass the ${previous.title} quiz to unlock` : 'Locked'
            const Icon = item.passed ? Check : item.unlocked ? BookOpen : Lock
            return <li key={item.section.title}>
              <button className="concept-navigation-item" type="button"
                aria-current={item === active ? 'true' : undefined} aria-controls={`${id}-topics`}
                disabled={!item.unlocked} onClick={() => onSelect(item.section)}>
                <span className={`concept-navigation-icon${item.passed ? ' is-complete' : ''}`}><Icon size={18} aria-hidden="true"/></span>
                <span className="concept-navigation-copy"><strong>{item.title}</strong><small>{description}</small></span>
                {item.unlocked && <ChevronRight className="concept-navigation-arrow" size={16} aria-hidden="true"/>}
              </button>
            </li>
          })}
        </ul>
        {active && <div className="concept-navigation-picker">
          <select aria-labelledby={`${id}-concepts`} aria-controls={`${id}-topics`} value={activeIndex}
            onChange={event => {
              const item = sections[Number(event.currentTarget.value)]
              if (item?.unlocked) onSelect(item.section)
            }}>
            {sections.map((item, index) => <option key={item.section.title} value={index} disabled={!item.unlocked}>
              {item.title}{item.unlocked ? (item.passed ? ' · Complete' : '') : ' · Locked'}
            </option>)}
          </select>
          <ChevronDown size={17} aria-hidden="true"/>
        </div>}
        {onNextConcept && <button className="button primary concept-navigation-next" type="button" onClick={onNextConcept}>
          Continue to next concept <ArrowRight size={16} aria-hidden="true"/>
        </button>}
      </nav>

      <section className="concept-study-topics" id={`${id}-topics`} aria-labelledby={`${id}-active`}>
        <header className="concept-topics-heading">
          <div>
            <h2 id={`${id}-active`}>{active?.title ?? 'Topics'}</h2>
            {active && active.topics.length > 0 && <p>{active.readCount} of {active.topics.length} topics read</p>}
          </div>
          {active && active.topics.length > 0 && (
            <div className="concept-reading-progress">
              <strong>{readingPercent}% read</strong>
              <Progress value={readingPercent} label={`${active.title} reading progress`}/>
            </div>
          )}
        </header>
        {continuation && continuation.stage !== 'reading' && <div className="concept-study-resume">
          <div>
            <strong>{continuation.stage === 'retry' ? 'Quiz retry available' : 'Quiz pending'}</strong>
            <p>Continue from {continuation.topic.title}.</p>
          </div>
          <button type="button" className="button primary" onClick={() => onTopic(continuation.topic)}>
            Open last topic <ArrowRight size={16} aria-hidden="true"/>
          </button>
        </div>}
        {active?.topics.length ? <ol className="concept-outline-topics" aria-labelledby={`${id}-active`}>
          {active.topics.map(({ topic, read }) => {
            const upNext = topic.id === nextTopicId
            return <li key={topic.id}>
              <button type="button" className={`cp-course-row concept-outline-topic${upNext ? ' is-next' : ''}`} onClick={() => onTopic(topic)}>
                <span className={`concept-topic-icon${read ? ' is-complete' : ''}`}>
                  {read ? <Check size={17} aria-hidden="true"/> : <BookOpen size={17} aria-hidden="true"/>}
                </span>
                <span className="concept-topic-copy">
                  <strong>{topic.title}</strong>
                  <small>{[read ? 'Read' : upNext ? (resumeReading ? 'Resume reading' : 'Up next') : 'Unread', topic.duration].filter(Boolean).join(' · ')}</small>
                </span>
                <ArrowRight className="concept-topic-arrow" size={17} aria-hidden="true"/>
              </button>
            </li>
          })}
        </ol> : <p className="concept-outline-empty">No topics are available yet.</p>}
      </section>
    </div>
  </section>
}
