import { ArrowRight, CheckCircle2, Cloud } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Certification, CourseCertificate, LearnerProgress } from '../types'
import CourseImage from '../CourseImage'
import { courseProgress, earnedCertificate, hasCourseProgress } from '../courseCompletion'
import { studyContinuation } from '../courseRoutes'
import { Progress, SpringButton } from './ui'

function CourseIcon({ course }: { course: Certification }) {
  return <CourseImage src={course.imageUrl} alt="" fallback={
    <span className="cp-course-monogram" aria-hidden="true">{course.provider.slice(0, 1).toUpperCase()}</span>
  }/>
}

export default function HomeCourses({
  catalog,
  progress,
  activePathId,
  certificates = [],
  onPath,
  onResume = onPath,
}: {
  catalog: Certification[]
  progress: LearnerProgress
  activePathId: string
  certificates?: CourseCertificate[]
  onPath: (id: string) => void
  onResume?: (id: string) => void
}) {
  const [tab, setTab] = useState<'progress' | 'complete' | null>(null)
  const stats = useMemo(() => catalog.map(course => {
    const hasCertificate = Boolean(earnedCertificate(certificates, course.id))
    const started = hasCourseProgress(course, progress)
    return { course, started, ...courseProgress(course, progress, hasCertificate) }
  }), [catalog, progress, certificates])
  const inProgress = stats.filter(item => item.started && !item.complete)
  const featured = inProgress.find(item => item.course.id === activePathId) ?? inProgress[0]
  const completed = stats.filter(item => item.complete)
  const selectedTab = tab ?? (inProgress.length ? 'progress' : 'complete')
  const rows = selectedTab === 'complete' ? completed : inProgress.filter(item => item.course.id !== featured?.course.id)
  const continuation = featured ? studyContinuation(featured.course, progress) : undefined

  if (!inProgress.length && !completed.length) return null

  return (
    <section className="cp-home-courses" aria-label="My courses">
      <div className="cp-my-courses-heading">
        <h2>My Courses</h2>
        <div className="cp-course-tabs" role="group" aria-label="Filter courses">
          <button type="button" aria-pressed={selectedTab === 'progress'} className={selectedTab === 'progress' ? 'is-active' : ''} onClick={() => setTab('progress')}>
            In Progress <span>{inProgress.length}</span>
          </button>
          <button type="button" aria-pressed={selectedTab === 'complete'} className={selectedTab === 'complete' ? 'is-active' : ''} onClick={() => setTab('complete')}>
            Complete <span>{completed.length}</span>
          </button>
        </div>
      </div>

      {selectedTab === 'progress' && featured && (
        <article className="cp-featured-course">
          <div className="cp-featured-course-top">
            <div className="cp-course-icon"><CourseIcon course={featured.course}/></div>
            <div className="cp-featured-copy">
              <span>CONTINUE</span>
              <h3>{featured.course.name}</h3>
              <small>{featured.course.provider} · {featured.course.level}</small>
            </div>
            <SpringButton className="cp-resume-course" onClick={() => onResume(featured.course.id)}>
              Resume <ArrowRight size={17}/>
            </SpringButton>
          </div>
          <div className="cp-featured-progress-copy">
            <strong>{featured.percent}%</strong>
            <span>{featured.topicsRead} of {featured.topicCount} topics read</span>
          </div>
          <Progress value={featured.percent} label={`${featured.course.name} progress`} className="course-progress-walk" walker/>
          {continuation && <div className="cp-featured-continuation">{continuation.stage === 'reading'
            ? `Continue reading: ${continuation.topic.title}`
            : `${continuation.title} · ${continuation.stage === 'retry' ? 'Quiz retry available' : 'Quiz pending'}`}</div>}
        </article>
      )}

      {rows.length > 0 ? (
        <div className="cp-course-list" aria-label={selectedTab === 'complete' ? 'Completed courses' : 'Other courses in progress'}>
          {rows.map(({ course, topicsRead, topicCount, percent, complete: isComplete }) => (
            <SpringButton key={course.id} className="cp-course-row" onClick={() => onPath(course.id)} aria-label={`${isComplete ? 'Review' : 'Continue'} ${course.name}`}>
              <span className="cp-course-icon"><CourseIcon course={course}/></span>
              <span className="cp-course-row-copy"><b>{course.name}</b><small>{topicsRead} of {topicCount} topics read</small></span>
              {isComplete
                ? <span className="cp-complete-mark"><CheckCircle2 size={19}/> Complete</span>
                : <><span className="cp-course-row-progress"><Progress value={percent} label={`${course.name} progress`}/></span><b className="cp-course-row-pct">{percent}%</b></>}
              <ArrowRight className="cp-course-row-arrow" size={17}/>
            </SpringButton>
          ))}
        </div>
      ) : selectedTab === 'complete' ? (
        <div className="cp-course-empty"><CheckCircle2 size={22}/><b>No completed courses yet</b><span>Finish a learning path and it will appear here.</span></div>
      ) : !featured ? (
        <div className="cp-course-empty"><Cloud size={22}/><b>Your course list is empty</b><span>Explore tracks to find your next learning path.</span></div>
      ) : null}
    </section>
  )
}
