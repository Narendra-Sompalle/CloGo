import { useEffect, useRef, useState, type RefObject } from 'react'
import { ArrowLeft } from 'lucide-react'
import { ApiError, apiRequest } from './api'
import Lesson from './Lesson'
import type { Certification, Topic } from './types'

type OpeningLesson = {
  id: string
  title: string
  duration_minutes: number
  summary: string
  example: string
  content_html: string | null
  terms: string[]
  section: string | null
  section_topic_count: number
  documentation_links: { title: string; provider_id: string; topic_label: string; url: string; is_sample: boolean }[]
}

type CoursePreview = {
  name: string
  description: string
  provider: string
  level: string
  hours: number
  credentials: Certification['credentials']
  lesson: OpeningLesson | null
  ai_available: boolean
  ai_remaining: number
}

export default function PublicCoursePreview({ courseId, scrollRegion, onBack, onContinue }: {
  courseId: string
  scrollRegion: RefObject<HTMLElement>
  onBack: () => void
  onContinue: (topicId?: string) => void
}) {
  const endpoint = `/api/v1/public/courses/${encodeURIComponent(courseId)}/preview`
  const [course, setCourse] = useState<CoursePreview | null>(null)
  const [loadError, setLoadError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatWidth, setChatWidth] = useState(390)
  const [prompt, setPrompt] = useState<{ id: number; topicId: string; prompt: string } | null>(null)
  const previewRequest = useRef<AbortController | null>(null)
  const questionRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    previewRequest.current = controller
    setLoadError('')
    void apiRequest<CoursePreview>(endpoint, { signal: controller.signal }).then(preview => {
      if (!controller.signal.aborted) {
        setCourse(preview)
      }
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : 'Could not load this course.')
    })
    return () => controller.abort()
  }, [endpoint, loadAttempt])
  useEffect(() => () => questionRequest.current?.abort(), [])

  const ask = async (question: string) => {
    if (!course?.ai_available || course.ai_remaining < 1 || questionRequest.current) throw new Error('The guest tutor is unavailable right now.')
    previewRequest.current?.abort()
    const controller = new AbortController()
    questionRequest.current = controller
    try {
      const result = await apiRequest<{ answer: string; remaining: number }>(`${endpoint}/ask`, {
        method: 'POST', body: JSON.stringify({ question }), signal: controller.signal,
      })
      if (!controller.signal.aborted) setCourse(current => current ? { ...current, ai_remaining: result.remaining } : current)
      return result.answer
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof ApiError && error.code === 'guest_preview_limit_reached') {
          setCourse(current => current ? { ...current, ai_remaining: 0 } : current)
        } else {
          setLoadAttempt(attempt => attempt + 1)
        }
      }
      throw new Error('CloGo couldn’t finish the answer. Please try again.')
    } finally {
      questionRequest.current = null
    }
  }

  const lesson = course?.lesson
  const topic: Topic | undefined = lesson ? {
    id: lesson.id, title: lesson.title,
    duration: lesson.duration_minutes > 0 ? `${lesson.duration_minutes} min` : '',
    summary: lesson.summary, example: lesson.example, keyTerms: lesson.terms,
    simple: '', simpleExample: '', contentHtml: lesson.content_html ?? undefined, questions: [],
    docs: (lesson.documentation_links ?? []).map(link => ({
      title: link.title, topic: link.topic_label, url: link.url, provider: link.provider_id, sample: link.is_sample,
    })),
  } : undefined
  const path: Certification | undefined = course && topic ? {
    id: courseId, name: course.name, provider: course.provider, level: course.level, description: course.description,
    hours: course.hours, credentials: course.credentials, topics: [topic],
  } : undefined
  const signIn = () => onContinue(lesson?.id)
  const sendPrompt = (topicId: string, text: string) => {
    setPrompt(current => ({ id: (current?.id ?? 0) + 1, topicId, prompt: text }))
    setChatOpen(true)
  }

  return <div className="adventure-app adv-reading adv-lesson-reading">
    <main ref={scrollRegion} id="adventure-main" className="adv-main" tabIndex={0}>
      <div className="adv-page">
        {course && lesson && topic && path ? <Lesson path={path} topic={topic} online status="Not started"
          offlineSaved={false} offlineSaving={false} offlineUpdatedAt={null} offlineError="" onSaveOffline={signIn}
          aiEnabled={course.ai_available && course.ai_remaining > 0}
          aiBlockMessage={course.ai_available ? 'You’ve used both guest AI questions.' : 'The guest AI tutor is temporarily unavailable.'}
          readingUpgrade={false} chatOpen={chatOpen} chatWidth={chatWidth} setChatWidth={setChatWidth}
          onExplainSimply={() => sendPrompt(topic.id, `Explain “${topic.title}” in simple English.`)}
          onRealWorldExample={() => sendPrompt(topic.id, `Give me a real-world example of “${topic.title}”.`)}
          initialPrompt={prompt} onChatClose={() => setChatOpen(false)}
          onBack={onBack} onQuiz={signIn} reading={{ read: false, busy: false, onRead: signIn }}
          conceptReading={lesson.section ? { title: lesson.section, topicIds: [lesson.id] } : undefined}
          guest={{ remaining: course.ai_remaining, topicCount: lesson.section_topic_count, ask, onContinue: signIn, onOpenChat: () => {
            setChatOpen(true)
            if (!questionRequest.current) setLoadAttempt(attempt => attempt + 1)
          } }}
        /> : <>
          <button className="back-link" type="button" onClick={onBack}><ArrowLeft size={16} /> All courses</button>
          {loadError && <p className="public-error" role="alert">{loadError} <button className="text-link" type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)}>Try again</button></p>}
          {!course && !loadError && <p role="status">Loading course preview…</p>}
          {course && <section className="empty-state">
            <h1>{course.name}</h1>
            <p>This course’s opening lesson is currently unavailable for preview.</p>
            <button className="button primary" type="button" onClick={signIn}>Log in to start</button>
          </section>}
        </>}
      </div>
    </main>
  </div>
}
