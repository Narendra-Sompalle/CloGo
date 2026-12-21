import { CartoonProvider } from './adventure/CartoonState'
import CartoonStudio from './adventure/CartoonStudio'
import Lesson from './Lesson'
import AdventureProfile from './adventure/AdventureProfile'
import PageIntro from './adventure/PageIntro'
import AdventureShell from './adventure/AdventureShell'
import AdventureDashboard from './adventure/AdventureDashboard'
import AdventurePath from './adventure/AdventurePath'
import CourseRoad from './adventure/CourseRoad'
import ConceptStudy from './adventure/ConceptStudy'
import AdventureQuiz from './adventure/AdventureQuiz'
import type { QuizResult } from './adventure/types'
import { AdventureProvider } from './adventure/AdventureState'
import type { AdventureScreen as Screen } from './adventure/types'
import LearnerProfileScreen, { OwnFollowSummary } from './LearnerProfile'
import ChallengeNotifications from './ChallengeNotifications'
import CertificateShare from './CertificateShare'
import CertificateArtwork, { CertificateDownload } from './CertificateArtwork'
import CourseCompletionScreen from './CourseCompletionScreen'
import CourseImage from './CourseImage'
import SectionRewardCelebration, { earnedSectionReward, type SectionReward } from './SectionRewardCelebration'
import { courseProgress, earnedCertificate, hasCourseProgress, requiredLessonsComplete } from './courseCompletion'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Award, BookOpen, BrainCircuit, Check, CheckCircle2, ChevronRight, Clock3, Cloud, Database, ListChecks, Map, Search, ShieldCheck, X } from 'lucide-react'
import { examDraftKey, getCatalog, getCourseCertificates, getLearnerProgress, getTopic, topicStatus, certificateFromFinalExam, recoverCompletedCourseCertificates } from './service'
import { api, ApiError, isAiUsageSummary, type AccountUser, type AiUsageSummary, type ApiRecord, type CertificationRecommendation } from './api'
import type { Certification, CertificationJourney, CourseCertificate, CourseConcept, LearnerProgress, Provider, Question, Topic, TopicStatus } from './types'
import LoginScreen from './LoginScreen'
import AdminInvitation from './AdminInvitation'
import AccountDeletion from './AccountDeletion'
import PracticeTestSection from './PracticeTest'
import { GuestDumpDownload } from './ExamDumpAction'
import QuizChallenges from './QuizChallenges'
import ActiveUsers from './ActiveUsers'
import ChallengesSection from './ChallengesSection'
import { activeDuelApi } from './activeDuelApi'
import Discussions from './Discussions'
import CoinLeaderboard, { CoinWalletPanel } from './Coins'
import { coinsChanged } from './coinApi'
import type { LevelVoucherReward } from './coinApi'
import LevelRewardCelebration from './LevelRewardCelebration'
import { useApiConnection } from './apiConnection'
import type { ChallengePerson } from './challengeApi'
import LearnerFeatures from './LearnerFeatures'
import PremiumSubscription from './PremiumSubscription'
import { premiumReturnLink } from './assessmentReview'
import OfflineLessons, { DeviceLessonLibrary } from './OfflineLessons'
import PublicLanding from './PublicLanding'
import AppLoadingScreen from './AppLoadingScreen'
import { clearOfflineLessons, listOfflineLessons, markOfflineLessonsStale, refreshOfflineLessons, saveOfflineLesson, type OfflineLesson } from './offlineLessons'
import { conceptForTopic, conceptIsMastered, conceptIsUnlocked, conceptTopicIds, topicIsRead } from './topicAccess'
import { canonicalPublicCoursePath, isLearningRoute, learningPageIsUnlocked, learningUrl, PUBLIC_COURSES_PATH, publicCourseId, resolveLearningPage, studyContinuation, topicPage, type LearningPage } from './courseRoutes'

const AdminArea = lazy(() => import('./AdminArea'))
const PremiumAssessmentHistory = lazy(() => import('./PremiumAssessmentHistory'))

const screenPaths: Partial<Record<Screen, string>> = {
  dashboard: '/', challenges: '/quiz-challenges',
  'active-users': '/active-users', leaderboard: '/leaderboard', discussions: '/discussions',
  'mock-test': '/practice-arena', 'certification-paths': '/certifications',
  profile: '/profile', settings: '/settings',
}
const challengeDetailRoute = /^\/(quiz-challenges|active-users)\/([\da-f-]{36})\/?$/i
const screenForPath = (path: string): Screen | null => {
  const challenge = challengeDetailRoute.exec(path)
  if (challenge) return challenge[1] === 'active-users' ? 'active-users' : 'challenges'
  if (/^\/discussions(?:\/[^/]+)?\/?$/.test(path)) return 'discussions'
  if (path === '/explore-tracks' || path === PUBLIC_COURSES_PATH) return 'dashboard'
  return Object.entries(screenPaths).find(([, route]) => route === path)?.[0] as Screen | undefined ?? null
}
const recordList = (value: any): any[] => Array.isArray(value) ? value : ['items', 'data', 'providers', 'paths', 'journeys', 'credentials', 'pathways', 'questions', 'attempts', 'certifications'].map(key => value?.[key]).find(Array.isArray) ?? []
const credentialCode = (value: any): string => String(value?.exam_code ?? value?.credential_code ?? value?.certificate_number ?? value?.code ?? value?.exam_id ?? '')
const aiUnavailableMessage = (usage: AiUsageSummary) => {
  if (usage.block_reason === 'AI_TOKEN_LIMIT_REACHED') {
    const reset = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(usage.period_end))
    return `Your daily reading AI allowance is used. It resets ${reset}.`
  }
  return usage.block_reason
    ? `Study help is unavailable: ${usage.block_reason}`
    : 'Study help is temporarily unavailable. Try again later.'
}
const PASS = 70
const EMPTY_LEARNER_PROGRESS: LearnerProgress = { activePathId: '', topicStatus: {}, savedTopics: [], attempts: [], activity: [] }
const mergeReadingProgress = (saved: LearnerProgress, current: LearnerProgress | null): LearnerProgress => ({
  ...saved,
  readTopics: [...new Set([...(saved.readTopics ?? []), ...(current?.readTopics ?? [])])],
  lastLessonTopics: { ...saved.lastLessonTopics, ...current?.lastLessonTopics },
})
const pathTopicsComplete = requiredLessonsComplete
const nextPathAfterCertificate = (catalog: Certification[], progress: LearnerProgress, certificates: CourseCertificate[], completedPathId: string) => {
  const completed = new Set([...certificates.map(certificate => certificate.pathId), ...catalog.filter(path => pathTopicsComplete(path, progress)).map(path => path.id)])
  const remaining = catalog.filter(path => !completed.has(path.id))
  const started = remaining.filter(path => path.id === progress.activePathId || progress.attempts.some(attempt => attempt.pathId === path.id) || hasCourseProgress(path, progress))
  if (started.length) return started.sort((a, b) => courseProgress(b, progress).percent - courseProgress(a, progress).percent || catalog.indexOf(a) - catalog.indexOf(b))[0]
  const completedIndex = catalog.findIndex(path => path.id === completedPathId)
  return [...remaining].sort((a, b) => {
    const ai = catalog.indexOf(a), bi = catalog.indexOf(b)
    return ((ai - completedIndex - 1 + catalog.length) % catalog.length) - ((bi - completedIndex - 1 + catalog.length) % catalog.length)
  })[0] ?? null
}
function App() {
  const [route, setRoute] = useState(() => window.location.pathname)
  const [locationHash, setLocationHash] = useState(() => window.location.hash)
  const pageScrollRegion = useRef<HTMLElement>(null)
  const pendingScroll = useRef<number | null>(null)
  const learningRoute = isLearningRoute(route)
  const previewCourseId = publicCourseId(route)
  useLayoutEffect(() => {
    const canonical = canonicalPublicCoursePath(route)
    if (canonical === route || window.location.pathname !== route) return
    const { search, hash } = window.location
    window.history.replaceState(window.history.state, '', canonical + search + hash)
    setRoute(canonical)
  }, [route])
  const previousRoute = useRef(route)
  const examLocation = useRef<string | null>(null)
  const [examFocused, setExamFocused] = useState(false)
  const handleExamFocus = useCallback((focused: boolean) => {
    examLocation.current = focused ? window.location.pathname + window.location.search : null
    setExamFocused(focused)
  }, [])
  useEffect(() => {
    const onHashChange = () => setLocationHash(window.location.hash)
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])
  useEffect(() => {
    const onPop = () => {
      if (examLocation.current) {
        window.history.pushState({}, '', examLocation.current)
        window.dispatchEvent(new Event('cloudpath:exam-navigation'))
        return
      }
      pendingScroll.current = window.history.state?.cloudpathScroll ?? (pageScrollRegion.current ? 0 : null)
      setRoute(window.location.pathname)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const navigate = (path: string, preserveScroll = false) => {
    if (examLocation.current) return
    if (window.location.pathname !== path) {
      const state = window.history.state ?? {}
      const trail: string[] = state.cloudpathTrail ?? []
      const scrollTop = pageScrollRegion.current?.scrollTop ?? window.scrollY
      window.history.replaceState({ ...state, cloudpathScroll: scrollTop }, '')
      window.history.pushState({ cloudpathTrail: [...trail.slice(-99), window.location.pathname] }, '', path)
      if (locationHash) setLocationHash('')
      pendingScroll.current = null
      if (pageScrollRegion.current || isLearningRoute(path)) {
        pendingScroll.current = preserveScroll ? scrollTop : 0
      }
    }
    setRoute(path)
  }
  const returnTo = (path: string) => {
    if (examLocation.current || window.location.pathname === path) return
    const trail: string[] = window.history.state?.cloudpathTrail ?? []
    const index = trail.lastIndexOf(path)
    if (index >= 0) window.history.go(index - trail.length)
    else navigate(path)
  }
  const [account, setAccount] = useState<AccountUser | null>(null)
  const [challengePrefill, setChallengePrefill] = useState<{ courseId: string; person: ChallengePerson } | null>(null)
  const [offlineLearnerId, setOfflineLearnerId] = useState(() => { try { return localStorage.getItem('cloudpath-offline-learner') ?? '' } catch { return '' } })
  const [offlineLessonCount, setOfflineLessonCount] = useState(0)
  const [offlineReadingTopic, setOfflineReadingTopic] = useState<string | null>(null)
  const [offlineLessonIds, setOfflineLessonIds] = useState<string[]>([])
  const [offlineLessonRows, setOfflineLessonRows] = useState<OfflineLesson[]>([])
  const [offlineSavingId, setOfflineSavingId] = useState('')
  const [offlineSaveError, setOfflineSaveError] = useState('')
  const [signedOutView, setSignedOutView] = useState<'auto' | 'signin' | 'offline'>('auto')
  const [authReady, setAuthReady] = useState(false)
  const [pendingSignOut] = useState(() => {
    try { return localStorage.getItem('cloudpath-pending-logout') === 'true' } catch { return false }
  })
  const sessionRestore = useRef<AbortController | null>(null)
  const viewingAdmin = account?.is_admin === true && route === '/admin'
  const online = useApiConnection(authReady && (account ? !viewingAdmin : Boolean(offlineLearnerId)))
  const displayName = account?.display_name?.trim() || account?.email.split('@')[0] || ''
  const [catalog, setCatalog] = useState<Certification[]>([])
  const [catalogRefreshing, setCatalogRefreshing] = useState(false)
  const [catalogError, setCatalogError] = useState('')
  const [progress, setProgress] = useState<LearnerProgress | null>(null)
  const [defaultScreen, setScreen] = useState<Screen>('dashboard')
  const learningPage = useMemo(() => resolveLearningPage(route, catalog), [route, catalog])
  useEffect(() => {
    if (!learningPage) return
    const canonical = learningUrl(catalog, learningPage)
    if (canonical === route || window.location.pathname !== route) return
    window.history.replaceState(window.history.state, '', canonical)
    setRoute(canonical)
  }, [catalog, learningPage, route])
  const screen: Screen = learningRoute
    ? learningPage?.view === 'topic' ? 'lesson' : learningPage?.view === 'quiz' ? 'quiz' : 'path'
    : defaultScreen
  useEffect(() => {
    if (!account?.learner_id || account.is_admin || isLearningRoute(window.location.pathname) || ['/practice-arena', '/settings', '/admin/invite'].includes(window.location.pathname)) return
    try {
      if (localStorage.getItem(examDraftKey(account.learner_id))) {
        navigate('/practice-arena')
        setScreen('mock-test')
      }
    } catch { /* The exam expiry worker can still finalize the server checkpoint. */ }
  }, [account?.learner_id, account?.is_admin])
  const exploreCoursesScroll = useRef(false)
  const pendingPublicCoursePath = useRef('')
  const pendingPublicTopic = useRef('')
  if (!pendingPublicCoursePath.current) {
    try {
      pendingPublicCoursePath.current = sessionStorage.getItem('cloudpath-pending-course-path') ?? ''
      pendingPublicTopic.current = sessionStorage.getItem('cloudpath-pending-course-topic') ?? ''
    } catch { /* Course continuation can still work for this session. */ }
  }
  const rememberPublicCourse = (id: string, topicId = '') => {
    pendingPublicCoursePath.current = id
    pendingPublicTopic.current = topicId
    try {
      if (id) {
        sessionStorage.setItem('cloudpath-pending-course-path', id)
        sessionStorage.setItem('cloudpath-pending-course-topic', topicId)
      } else {
        sessionStorage.removeItem('cloudpath-pending-course-path')
        sessionStorage.removeItem('cloudpath-pending-course-topic')
      }
    } catch { /* The course request is also held in memory. */ }
  }
  const learnerProfileRoute = route.match(/^\/learners\/([a-f0-9]{32})\/?$/)
  useEffect(() => { if (learnerProfileRoute) setScreen('learner-profile'); else setScreen(current => current === 'learner-profile' ? 'leaderboard' : current) }, [route])
  const discussionRoute = route.match(/^\/discussions(?:\/([^/]+))?\/?$/)
  useEffect(() => { if (route.startsWith('/discussions')) setScreen('discussions') }, [route])
  useEffect(() => {
    if (route === '/explore-tracks') {
      setScreen('dashboard')
      navigate('/')
      return
    }
    const routedScreen = screenForPath(route)
    if (routedScreen) setScreen(routedScreen)
  }, [route])
  useEffect(() => {
    if (!exploreCoursesScroll.current || screen !== 'dashboard' || !progress) return
    requestAnimationFrame(() => document.getElementById('learn-explore-catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    exploreCoursesScroll.current = false
  }, [screen, route, progress])
  const [pathId, setPathId] = useState('aws-practitioner')
  const [loading, setLoading] = useState(true)
  useLayoutEffect(() => {
    if (pendingScroll.current === null || (!authReady && !pageScrollRegion.current) || (account && loading && !progress && learningRoute)) return
    const routeScreen = learnerProfileRoute ? 'learner-profile' : screenForPath(route)
    if (account && routeScreen && routeScreen !== screen) return

    const restoreScroll = () => {
      const top = pendingScroll.current
      if (top === null) return
      pendingScroll.current = null
      const target = pageScrollRegion.current ?? window
      target.scrollTo({ top, behavior: 'instant' })
    }
    if (!account) {
      restoreScroll()
      return
    }
    const frame = requestAnimationFrame(restoreScroll)
    return () => cancelAnimationFrame(frame)
  }, [route, screen, authReady, account, loading, progress, learningRoute])
  const [error, setError] = useState('')
  const [provider, setProvider] = useState('All providers')
  const [level, setLevel] = useState('All levels')
  const [search, setSearch] = useState('')
  const [qIndex, setQIndex] = useState(0)
  const [selected, setSelected] = useState<number | null>(null)
  const [answers, setAnswers] = useState<{ question: Question; choice: number; correct: boolean; explanation: string | null; choiceFeedback: { option_id: string; explanation: string }[] }[]>([])
  const [quizSubmitting, setQuizSubmitting] = useState(false)
  const quizSubmittingRef = useRef(false)
  const [result, setResult] = useState<QuizResult | null>(null)
  const [, setSimpleOpen] = useState(false)
  const [chatOpen, setChatOpen] = useState(false)
  const [chatWidth, setChatWidth] = useState(390)
  const [chatPrompt, setChatPrompt] = useState<{ id: number; topicId: string; prompt: string } | null>(null)
  useEffect(() => { if (screen !== 'lesson') { setChatOpen(false); setChatPrompt(null) } }, [screen])
  const [notice, setNotice] = useState('')
  const [sectionReward, setSectionReward] = useState<SectionReward | null>(null)
  useEffect(() => setSectionReward(null), [route])
  const [dashboardData, setDashboardData] = useState<any>(null)
  const [dashboardError, setDashboardError] = useState('')
  const challengeOpenId = challengeDetailRoute.exec(route)?.[2] ?? ''
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null)
  const [aiUsageError, setAiUsageError] = useState('')
  const aiUsageRequest = useRef(0)
  const [learnerId, setLearnerId] = useState('')
  const [courseCertificates, setCourseCertificates] = useState<CourseCertificate[]>([])
  const [credentialRecommendations, setCredentialRecommendations] = useState<CertificationRecommendation[]>([])
  const [externalCertifications, setExternalCertifications] = useState<any[]>([])
  const [quizRemoteId, setQuizRemoteId] = useState('')
  const [quizQuestions, setQuizQuestions] = useState<Question[]>([])
  const [quizLoadRoute, setQuizLoadRoute] = useState('')
  const requestedQuiz = useRef('')
  const startedReading = useRef('')
  const lessonPositionWrites = useRef<Promise<unknown>>(Promise.resolve())
  const [markingRead, setMarkingRead] = useState(false)
  const [quizError, setQuizError] = useState('')
  const [quizPassPercent, setQuizPassPercent] = useState(PASS)
  const [courseExamPathId, setCourseExamPathId] = useState('')
  const [lessonDetail, setLessonDetail] = useState<{ topic: Topic; learnerId: string } | null>(null)
  const [lessonDetailError, setLessonDetailError] = useState('')
  const [lessonDetailRetry, setLessonDetailRetry] = useState(0)
  const path = learningRoute ? learningPage?.course : catalog.find(p => p.id === pathId) ?? catalog[0]
  const quizConcept = learningPage?.view === 'quiz' ? learningPage.concept : undefined
  const quizSection = quizConcept ? learningPage?.section : undefined
  const nextQuizSection = quizConcept && quizSection ? quizConcept.sections[quizConcept.sections.indexOf(quizSection) + 1] : undefined
  const conceptIndex = path?.concepts?.findIndex(item => item.id === learningPage?.concept?.id) ?? -1
  const followingConcept = conceptIndex >= 0 ? path?.concepts?.[conceptIndex + 1] : undefined
  const catalogTopic = learningPage?.topic ?? (path && quizSection
    ? path.topics.find(item => item.id === quizSection.topic_ids[0])
    : path?.topics[0])
  const learningLocked = !!(progress && learningPage && !learningPageIsUnlocked(learningPage, progress))
  const readingTopicId = screen === 'lesson' && !learningLocked && progress ? catalogTopic?.id : undefined
  const readingPathId = readingTopicId ? path?.id : undefined
  useEffect(() => {
    setLessonDetailError('')
    if (!readingTopicId || !readingPathId || !learnerId || !online) return
    const controller = new AbortController()
    const { signal } = controller
    void getTopic(readingPathId, readingTopicId, signal).then(detail => {
      if (!signal.aborted) setLessonDetail({ topic: detail, learnerId })
    }).catch(error => {
      if (!signal.aborted) setLessonDetailError(error instanceof Error ? error.message : 'Could not load the lesson content.')
    })
    return () => controller.abort()
  }, [readingTopicId, readingPathId, learnerId, online, lessonDetailRetry])
  const loadedTopic = lessonDetail && lessonDetail.learnerId === learnerId && lessonDetail.topic.id === readingTopicId ? lessonDetail.topic : null
  const downloadedTopic = !online && readingTopicId ? offlineLessonRows.find(row => row.topicId === readingTopicId && row.learnerId === learnerId) : undefined
  const topic = catalogTopic && loadedTopic ? {
    ...loadedTopic,
    required: catalogTopic.required,
    placement: catalogTopic.placement,
    docs: [...loadedTopic.docs, ...catalogTopic.docs.filter(link => !loadedTopic.docs.some(item => item.url === link.url))],
  } : catalogTopic && downloadedTopic ? {
    ...catalogTopic,
    contentHtml: downloadedTopic.publishedHtml,
    keyTerms: downloadedTopic.keyTerms,
  } : catalogTopic
  const readingConcept = path && topic ? conceptForTopic(path, topic.id) : undefined
  const readingSection = readingConcept?.sections.find(section => topic && section.topic_ids.includes(topic.id))
  const completesConceptOnRead = !!(path && topic && readingSection && progress &&
    !topicIsRead(path, topic.id, progress) &&
    readingSection.topic_ids.every(id => id === topic.id || topicIsRead(path, id, progress)))
  const quizTopic = topic ? { ...topic, title: quizSection?.title || quizConcept?.title || topic.title, questions: quizQuestions } : undefined
  const isCourseComplete = (course: Certification) => !!progress && pathTopicsComplete(course, progress)
  const issueCertificate = async (certificate: CourseCertificate) => {
    const updatedCertificates = [certificate, ...courseCertificates.filter(item => item.id !== certificate.id && item.pathId !== certificate.pathId)]
    setCourseCertificates(updatedCertificates)
    setNotice('Certificate issued and saved to your profile')
    if (learnerId) {
      try {
        const [savedCertificates, recommendations] = await Promise.all([getCourseCertificates(learnerId), api.certificationRecommendations(learnerId)])
        setCourseCertificates(savedCertificates)
        setCredentialRecommendations(recommendations)
      } catch { /* The certificate returned by the API remains visible if a follow-up refresh fails. */ }
    }
    if (progress) {
      const next = nextPathAfterCertificate(catalog, progress, updatedCertificates, certificate.pathId)
      if (next) {
        setPathId(next.id)
        setProgress(current => current ? { ...current, activePathId: next.id } : current)
        if (learnerId) void api.setActivePath(learnerId, next.id).then(async () => { setProgress(await getLearnerProgress(learnerId)); await loadDashboard(learnerId, next.id) }).catch(reason => setDashboardError(reason instanceof Error ? reason.message : 'Could not update your next learning path.'))
      }
    }
  }
  const overall = useMemo(() => progress && catalog.length ? Math.round(catalog.flatMap(c => c.topics.map(t => topicStatus(progress, c.id, t.id))).filter(s => s === 'Mastered').length / catalog.reduce((n, c) => n + c.topics.length, 0) * 100) : 0, [progress, catalog])

  const dashboardRequest = useRef(0)
  const loadDashboard = async (id: string, preferredPathId?: string) => {
    const request = ++dashboardRequest.current
    try {
      const data = await api.dashboard(id, { timezone_offset_minutes: -new Date().getTimezoneOffset(), goal_days: 4, activity_limit: 10 })
      if (request !== dashboardRequest.current) return
      setDashboardData(data)
      setDashboardError('')
      if (preferredPathId === undefined && data.active_path_id) setPathId(data.active_path_id)
    } catch (reason) {
      if (request === dashboardRequest.current) setDashboardError(reason instanceof Error ? reason.message : 'Could not load your dashboard.')
    }
  }
  const refreshCatalog = useCallback(async () => {
    setCatalogRefreshing(true); setCatalogError('')
    try {
      const latest = await getCatalog()
      setCatalog(latest)
      if (latest.length) setPathId(current => latest.some(item => item.id === current) ? current : latest[0].id)
    } catch (reason) {
      setCatalogError(reason instanceof Error ? reason.message : 'Could not load learning paths.')
    } finally { setCatalogRefreshing(false) }
  }, [])
  const learnOnline = screen === 'dashboard' && online
  const wasLearningOnline = useRef(learnOnline)
  useEffect(() => {
    const enteringLearn = learnOnline && !wasLearningOnline.current
    wasLearningOnline.current = learnOnline
    if (!learnOnline || viewingAdmin || !learnerId) return
    if (enteringLearn) void refreshCatalog()
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void refreshCatalog()
    }
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => document.removeEventListener('visibilitychange', refreshWhenVisible)
  }, [learnOnline, viewingAdmin, learnerId, refreshCatalog])
  const refreshAiUsage = useCallback(async (id?: string) => {
    if (!id) return
    const request = ++aiUsageRequest.current
    try {
      const usage: unknown = await api.aiUsage(id)
      if (request !== aiUsageRequest.current) return
      if (!isAiUsageSummary(usage)) throw new Error('Study help is temporarily unavailable.')
      setAiUsage(usage)
      setAiUsageError('')
    } catch (reason) {
      if (request !== aiUsageRequest.current) return
      setAiUsage(null)
      setAiUsageError(reason instanceof Error ? reason.message : 'Could not check whether study help is available.')
    }
  }, [])
  const refreshSubscriptionAccess = useCallback(() => {
    void refreshAiUsage(account?.learner_id)
  }, [account?.learner_id, refreshAiUsage])
  const reloadRequest = useRef(0)
  const reload = async (user: AccountUser | null = account) => {
    if (!user) return
    const request = ++reloadRequest.current
    const current = () => request === reloadRequest.current
    const id = user.learner_id
    setLoading(true)
    setError('')
    setLearnerId(id)
    void api.certifications(id).then(rows => {
      if (current()) setExternalCertifications(recordList(rows))
    }).catch(() => { /* Recorded credentials can still be refreshed from the profile. */ })

    const readOfflineLessons = async () => {
      const rows = await listOfflineLessons(id)
      if (!current()) return
      setOfflineLessonRows(rows)
      setOfflineLessonIds(rows.map(row => row.topicId))
      setOfflineLessonCount(rows.length)
    }
    try {
      const catalogPromise = getCatalog()
      const [courses, savedProgress, certificates] = await Promise.all([
        catalogPromise, getLearnerProgress(id, catalogPromise), getCourseCertificates(id),
      ])
      if (!current()) return
      const savedCertificates = await recoverCompletedCourseCertificates(id, courses, savedProgress, certificates)
      if (!current()) return
      let activeId = courses.some(course => course.id === savedProgress.activePathId) ? savedProgress.activePathId : courses[0]?.id ?? ''
      const active = courses.find(course => course.id === activeId)
      const next = active && (savedCertificates.some(certificate => certificate.pathId === activeId) || pathTopicsComplete(active, savedProgress))
        ? nextPathAfterCertificate(courses, savedProgress, savedCertificates, activeId)
        : null
      if (next) activeId = next.id

      setCatalog(courses)
      setCourseCertificates(savedCertificates)
      setProgress(next ? { ...savedProgress, activePathId: activeId } : savedProgress)
      setPathId(activeId)
      setOfflineLearnerId(id)
      try { localStorage.setItem('cloudpath-offline-learner', id) } catch { /* Offline access remains scoped to IndexedDB. */ }

      if (next) void api.setActivePath(id, activeId).catch(() => { /* The saved learning position remains available. */ })
      void loadDashboard(id, activeId)
      void api.certificationRecommendations(id).then(rows => {
        if (current()) setCredentialRecommendations(rows)
      }).catch(() => { /* Keep recommendations already on screen. */ })
      void readOfflineLessons().catch(() => {})
      void refreshOfflineLessons(id, courses, getTopic).catch(() => markOfflineLessonsStale(id)).then(readOfflineLessons).catch(() => {})
    } catch (reason) {
      if (!current()) return
      void markOfflineLessonsStale(id).then(readOfflineLessons).catch(() => {})
      setError(reason instanceof Error ? reason.message : 'We couldn’t load your learning data. Please try again.')
    } finally {
      if (current()) setLoading(false)
    }
  }
  useEffect(() => {
    const leavingAdmin = previousRoute.current === '/admin' && route !== '/admin'
    previousRoute.current = route
    if (!account?.is_admin || ['/admin', '/admin/invite'].includes(route)) return
    if (leavingAdmin || (!loading && !progress && !error)) void reload(account)
  }, [route, account?.id, account?.is_admin, loading, progress, error])
  useEffect(() => {
    const controller = new AbortController()
    sessionRestore.current = controller
    const { signal } = controller
    if (pendingSignOut) {
      void api.logout(signal).then(() => {
        try { localStorage.removeItem('cloudpath-pending-logout') } catch { /* The next sign-in can clear the marker. */ }
      }).catch(reason => {
        if (reason instanceof ApiError && reason.status === 401) {
          try { localStorage.removeItem('cloudpath-pending-logout') } catch { /* No usable session remains. */ }
        }
      }).finally(() => {
        if (signal.aborted) return
        setLoading(false)
        setAuthReady(true)
      })
      return () => controller.abort()
    }
    void api.me(signal).then(user => {
      if (signal.aborted) return
      setAccount(user)
      setAuthReady(true)
      if (window.location.pathname === '/admin' && user.is_admin) {
        setLoading(false)
        return
      }
      if (window.location.pathname === '/admin') navigate('/')
      void reload(user)
    }).catch(reason => {
      if (signal.aborted) return
      setAccount(null)
      setLoading(false)
      setAuthReady(true)
      if (!(reason instanceof ApiError) || reason.status !== 401) setError(reason instanceof Error ? reason.message : 'Could not restore your session.')
    })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (offlineLearnerId) void listOfflineLessons(offlineLearnerId).then(rows => { setOfflineLessonRows(rows); setOfflineLessonIds(rows.map(row => row.topicId)); setOfflineLessonCount(rows.length) }).catch(() => {})
  }, [])
  useEffect(() => { const onContentUpdated = () => { if (account) void reload(account) }; window.addEventListener('cloudpath:content-updated', onContentUpdated); return () => window.removeEventListener('cloudpath:content-updated', onContentUpdated) }, [account])
  useEffect(() => { const onOtherTabUpdate = (event: StorageEvent) => { if (event.key === 'cloudpath:content-updated') window.dispatchEvent(new Event('cloudpath:content-updated')) }; window.addEventListener('storage', onOtherTabUpdate); return () => window.removeEventListener('storage', onOtherTabUpdate) }, [])
  useEffect(() => { const onUnauthorized = () => clearAccount(); window.addEventListener('cloudpath:unauthorized', onUnauthorized); return () => window.removeEventListener('cloudpath:unauthorized', onUnauthorized) }, [])
  useEffect(() => {
    const id = account?.learner_id
    if (!id || viewingAdmin) { setAiUsage(null); setAiUsageError(''); return }
    const refresh = () => {
      if (document.visibilityState === 'visible') void refreshAiUsage(id)
    }
    refresh()
    const timer = window.setInterval(refresh, 30_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      ++aiUsageRequest.current
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [account?.learner_id, refreshAiUsage, viewingAdmin])
  useEffect(() => {
    if (!account || account.is_admin || !learnerId || !online) return
    let live = true
    let refreshing = false
    const heartbeat = async () => {
      if (!live || refreshing || document.hidden) return
      refreshing = true
      try { await activeDuelApi.presence() }
      catch { /* The next heartbeat or notification connection can retry. */ }
      finally { refreshing = false }
    }
    const visible = () => { if (document.visibilityState === 'visible') void heartbeat() }
    void heartbeat()
    const timer = window.setInterval(() => { void heartbeat() }, 15_000)
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('focus', visible)
    return () => { live = false; window.clearInterval(timer); document.removeEventListener('visibilitychange', visible); window.removeEventListener('focus', visible) }
  }, [account?.id, account?.is_admin, learnerId, online])
  useEffect(() => {
    if (screen !== 'dashboard' || !progress || !path) return
    const currentIsComplete = courseCertificates.some(certificate => certificate.pathId === path.id) || pathTopicsComplete(path, progress)
    if (!currentIsComplete) return
    const next = nextPathAfterCertificate(catalog, progress, courseCertificates, path.id)
    if (!next || next.id === path.id) return
    setPathId(next.id)
    setProgress(current => current ? { ...current, activePathId: next.id } : current)
    if (learnerId) void api.setActivePath(learnerId, next.id).catch(reason => setDashboardError(reason instanceof Error ? reason.message : 'Could not update your active learning path.'))
  }, [screen, path?.id, progress, courseCertificates, catalog, learnerId])
  useEffect(() => { document.documentElement.removeAttribute('data-theme'); try { localStorage.removeItem('cloudpath-theme') } catch { /* The obsolete preference is ignored if storage is unavailable. */ } }, [])
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 2400); return () => window.clearTimeout(timer) }, [notice])

  const persistTopicStatus = (pathKey: string, topicKey: string, status: 'learning' | 'needs_review' | 'mastered', keepCourse = false) => {
    const displayStatus: TopicStatus = status === 'mastered' || progress?.topicStatus[`${pathKey}:${topicKey}`] === 'Mastered' ? 'Mastered' : status === 'needs_review' ? 'Needs review' : 'Learning'
    setProgress(current => current ? { ...current, topicStatus: { ...current.topicStatus, [`${pathKey}:${topicKey}`]: displayStatus } } : current)
    if (!learnerId) return
    void api.setTopicStatus(learnerId, pathKey, topicKey, status).then(async () => {
      const saved = await getLearnerProgress(learnerId)
      setProgress(current => mergeReadingProgress(saved, current))
      await loadDashboard(learnerId, keepCourse ? pathKey : undefined)
    }).catch(reason => setDashboardError(reason instanceof Error ? reason.message : 'Could not update topic progress.'))
  }
  const saveLessonPosition = (targetPathId: string, targetTopicId: string) => {
    if (!learnerId) return
    setProgress(current => current ? {
      ...current, lastLessonTopics: { ...current.lastLessonTopics, [targetPathId]: targetTopicId },
    } : current)
    lessonPositionWrites.current = lessonPositionWrites.current
      .then(() => api.updateResume(learnerId, { path_id: targetPathId, topic_id: targetTopicId, activity_type: 'lesson', state: 'in_progress' }))
      .catch(() => {})
  }
  const openStudy = (page: LearningPage, preserveScroll = false) => {
    if (!progress) return
    if (!learningPageIsUnlocked(page, progress)) {
      setNotice('Pass the previous quiz to continue.')
      return
    }
    setChatOpen(false)
    setChatPrompt(null)
    setSimpleOpen(false)
    navigate(learningUrl(catalog, page), preserveScroll)
  }
  const openTopic = (id: string) => {
    const next = path?.topics.find(item => item.id === id)
    if (path && next) openStudy(topicPage(path, next))
  }
  const showCourseRoadmap = () => {
    if (path) returnTo(learningUrl(catalog, { course: path, view: 'course' }))
  }
  const openNextConcept = () => {
    if (path && followingConcept) openStudy({ course: path, concept: followingConcept, view: 'concept' })
  }
  const continueAfterConceptQuiz = () => {
    if (!result?.passed) return
    if (path && quizConcept && nextQuizSection) {
      openStudy({ course: path, concept: quizConcept, section: nextQuizSection, view: 'section' })
    } else if (followingConcept) openNextConcept()
    else showCourseRoadmap()
  }
  const backToLearningParent = () => {
    if (!learningPage) return
    const { course, concept, section, view } = learningPage
    const trail: string[] = window.history.state?.cloudpathTrail ?? []
    if (view === 'course') {
      returnTo([...trail].reverse().find(item => !isLearningRoute(item)) ?? '/')
      return
    }
    if (view === 'quiz' && learningPage.topic) {
      returnTo(learningUrl(catalog, topicPage(course, learningPage.topic)))
      return
    }
    const parent: LearningPage = (view === 'topic' || view === 'quiz') && concept && section ? { course, concept, section, view: 'section' }
      : concept && (view === 'section' || view === 'quiz') ? { course, concept, view: 'concept' }
      : { course, view: 'course' }
    returnTo(learningUrl(catalog, parent))
  }
  useEffect(() => {
    if (screen !== 'lesson') {
      startedReading.current = ''
      return
    }
    if (!learningPage?.topic || !path || !progress || !learnerId || learningLocked || startedReading.current === route) return
    startedReading.current = route
    const item = learningPage.topic
    if (topicStatus(progress, path.id, item.id) === 'Mastered' || earnedCertificate(courseCertificates, path.id)) return
    saveLessonPosition(path.id, item.id)
    if (topicStatus(progress, path.id, item.id) === 'Not started') persistTopicStatus(path.id, item.id, 'learning')
  }, [screen, route, path, progress, learnerId, learningPage, learningLocked, courseCertificates])
  const finishReading = async (next?: LearningPage) => {
    if (!path || !topic || !progress || markingRead) return
    if (!topicIsRead(path, topic.id, progress)) {
      setMarkingRead(true)
      try {
        await api.markTopicRead(learnerId, path.id, topic.id)
        const key = `${path.id}:${topic.id}`
        setProgress(current => current ? { ...current, readTopics: [...new Set([...(current.readTopics ?? []), key])] } : current)
      } catch (reason) {
        setNotice(reason instanceof Error ? reason.message : 'Could not save your reading progress.')
        return
      } finally {
        setMarkingRead(false)
      }
    }
    if (window.location.pathname !== route) return
    if (completesConceptOnRead && readingConcept && readingSection) {
      openStudy({ course: path, concept: readingConcept, section: readingSection, view: 'quiz' })
    } else if (next) openStudy(next)
    else if (readingSection) backToLearningParent()
    else setNotice('Topic marked as read')
  }
  const quizRequest = useRef(0)
  const loadQuiz = async (targetPath: Certification, targetTopic: Topic, concept?: CourseConcept) => {
    const request = ++quizRequest.current
    const current = () => request === quizRequest.current && window.location.pathname === route
    setQuizLoadRoute(route)
    setQuizQuestions([])
    setQIndex(0)
    setSelected(null)
    setAnswers([])
    setResult(null)
    setQuizError('')
    setQuizRemoteId('')
    setQuizPassPercent(PASS)
    try {
      let detail: ApiRecord
      if (concept && quizSection) {
        detail = await api.conceptQuiz(learnerId, targetPath.id, concept.id, quizSection.title)
      } else {
        const [published] = recordList(await api.quizzes({ topic_id: targetTopic.id }))
        if (!published) throw new Error('No published quiz is available for this topic yet.')
        detail = await api.quiz(String(published.id ?? published.quiz_id))
      }
      if (!current()) return
      const normalized: Question[] = recordList(detail.questions).map(question => {
        const options = recordList(question.options)
        return {
          id: String(question.id ?? question.question_id),
          kind: question.kind === 'scenario' ? 'Scenario' : 'Multiple choice',
          prompt: question.prompt ?? question.question_text ?? question.text ?? '',
          concept: question.concept ?? '',
          options: options.map(option => typeof option === 'string' ? option : option.option_text ?? option.text ?? option.label ?? option.content ?? ''),
          optionIds: options.map(option => typeof option === 'string' ? '' : String(option.id ?? option.option_id ?? '')),
          answer: -1,
          explanation: '',
        }
      })
      if (!normalized.length) throw new Error('This quiz has no published questions yet.')
      setQuizPassPercent(Number(detail.pass_percent ?? PASS))
      setQuizRemoteId(String(detail.id ?? detail.quiz_id))
      setQuizQuestions(normalized)
    } catch (reason) {
      if (current()) setQuizError(reason instanceof Error ? reason.message : 'Could not load this quiz.')
    }
  }
  useEffect(() => {
    if (screen !== 'quiz') {
      requestedQuiz.current = ''
      return
    }
    if (!path || !topic || !learnerId || !progress || learningLocked || requestedQuiz.current === route) return
    requestedQuiz.current = route
    void loadQuiz(path, topic, quizConcept)
  }, [screen, route, path, topic, learnerId, progress, learningLocked, quizConcept, quizSection])
  const startQuiz = () => { if (path && topic) openStudy({ ...topicPage(path, topic), view: 'quiz' }) }
  const submitAnswer = async () => {
    if (quizSubmittingRef.current || selected === null || !path || !quizTopic || !quizQuestions.length) return
    const question = quizQuestions[qIndex]
    const next = answers.length === quizQuestions.length ? answers : [
      ...answers, { question, choice: selected, correct: false, explanation: null, choiceFeedback: [] },
    ]
    setAnswers(next)
    if (qIndex < quizQuestions.length - 1) {
      setQIndex(qIndex + 1)
      setSelected(null)
      return
    }
    quizSubmittingRef.current = true
    setQuizError('')
    setQuizSubmitting(true)
    try {
      const response = await api.submitQuiz(quizRemoteId, learnerId, {
        path_id: path.id,
        ...(quizConcept && quizSection ? { concept_id: quizConcept.id, section_title: quizSection.title } : {}),
        answers: next.map(a => ({ question_id: a.question.id, option_id: a.question.optionIds?.[a.choice] })),
      })
      coinsChanged()
      const mastered = new Set<string>(response.mastered_topic_ids ?? [])
      const awardedCoins = earnedSectionReward(response.passed, response.xp_awarded)
      const rawLevelReward = response.level_reward
      const levelReward = rawLevelReward && typeof rawLevelReward === 'object' ? rawLevelReward as unknown as LevelVoucherReward : null
      if (awardedCoins && window.location.pathname === route) {
        const topicIndex = path.topics.findIndex(item => item.id === quizTopic.id)
        setNotice('')
        setSectionReward({
          pathId: path.id,
          topicTitle: quizTopic.title,
          xp: awardedCoins,
          levelReward,
          nextTopicId: quizConcept ? null : path.topics[topicIndex + 1]?.id ?? null,
          courseComplete: Boolean(response.certificate) || path.topics
            .filter(item => item.required !== false)
            .every(item => mastered.has(item.id) || progress && topicStatus(progress, path.id, item.id) === 'Mastered'),
        })
      }
      if (response.certificate) {
        const certificate = certificateFromFinalExam(response.certificate, learnerId)
        setCourseCertificates(current => [certificate, ...current.filter(item => item.pathId !== certificate.pathId)])
        if (!awardedCoins) setNotice('Course completed. Your certificate is saved in Profile.')
      }
      const review = recordList(response.answer_review ?? response.answers)
      setAnswers(next.map((a, index) => {
        const item = review.find(entry => String(entry.question_id ?? entry.id) === a.question.id) ?? review[index] ?? {}
        const correctId = item.correct_option_id ?? item.correct_option?.id
        const correctIndex = a.question.optionIds?.findIndex(id => id === String(correctId)) ?? -1
        const explanation = typeof item.explanation === 'string' ? item.explanation : null
        const choiceFeedback = Array.isArray(item.choice_feedback) ? item.choice_feedback.map((entry: any) => ({
          option_id: String(entry.option_id ?? ''), explanation: entry.explanation ?? null,
        })) : []
        return { ...a, correct: Boolean(item.correct ?? item.is_correct), explanation, choiceFeedback,
          question: { ...a.question, answer: correctIndex, explanation: explanation ?? '' } }
      }))
      setResult({
        score: Number(response.score ?? 0), total: Number(response.total ?? next.length),
        passed: Boolean(response.passed), passPercent: Number(response.pass_percent ?? quizPassPercent),
        concepts: review.filter(item => item.correct === false || item.is_correct === false).map(item => item.concept ?? 'Review this answer'),
        attemptId: String(response.attempt_id ?? ''), reviewAvailable: response.review_available === true,
        summaryAvailable: response.summary_available !== false,
      })
      if (quizSection) {
        setProgress(current => {
          if (!current) return current
          const statuses = { ...current.topicStatus }
          for (const id of quizSection.topic_ids) {
            const key = `${path.id}:${id}`
            if (mastered.has(id)) statuses[key] = 'Mastered'
            else if (statuses[key] !== 'Mastered') statuses[key] = 'Needs review'
          }
          return { ...current, topicStatus: statuses }
        })
        void loadDashboard(learnerId, path.id)
      } else if (response.summary_available !== false) {
        persistTopicStatus(path.id, quizTopic.id, response.passed ? 'mastered' : 'needs_review', true)
      } else {
        void getLearnerProgress(learnerId, Promise.resolve(catalog)).then(setProgress).catch(() => {})
      }
    } catch (reason) {
      setQuizError(reason instanceof Error ? reason.message : 'Could not submit your quiz.')
    } finally {
      quizSubmittingRef.current = false
      setQuizSubmitting(false)
    }
  }
  const choosePath = (id: string, resume = false, previewTopicId?: string) => {
    const course = catalog.find(item => item.id === id)
    if (!course) return
    setPathId(id)
    const certified = earnedCertificate(courseCertificates, id)
    const continuation = resume && progress && !certified ? studyContinuation(course, progress) : undefined
    const previewTopic = previewTopicId ? course.topics.find(topic => topic.id === previewTopicId) : undefined
    const previewPage = previewTopic ? topicPage(course, previewTopic) : undefined
    openStudy(previewPage && progress && learningPageIsUnlocked(previewPage, progress)
      ? previewPage
      : continuation?.page ?? { course, view: 'course' })
    if (certified) return
    setProgress(current => current ? { ...current, activePathId: id } : current)
    if (learnerId) void api.setActivePath(learnerId, id).then(async () => {
      const saved = await getLearnerProgress(learnerId)
      setProgress(current => mergeReadingProgress(saved, current))
      await loadDashboard(learnerId, id)
    }).catch(reason => setDashboardError(reason instanceof Error ? reason.message : 'Could not update your active path.'))
  }
  useEffect(() => {
    const requestedCourseId = previewCourseId || pendingPublicCoursePath.current
    if (!requestedCourseId || !account || loading) return
    if (account.is_admin && !previewCourseId) { rememberPublicCourse(''); return }
    if (!progress) return
    const requestedTopicId = pendingPublicCoursePath.current === requestedCourseId ? pendingPublicTopic.current : undefined
    rememberPublicCourse('')
    if (!catalog.some(course => course.id === requestedCourseId)) {
      nav('catalog')
      setNotice('That course is no longer available.')
      return
    }
    choosePath(requestedCourseId, false, requestedTopicId)
  }, [account, loading, progress, catalog, learnerId, previewCourseId])
  const normalizedSearch = search.trim().toLowerCase()
  const hasStartedCourse = (course: Certification) => Boolean(progress && hasCourseProgress(course, progress))
  const hasMyCourses = catalog.some(course => hasStartedCourse(course) || earnedCertificate(courseCertificates, course.id))
  const filtered = catalog.filter(course => {
    if ((provider !== 'All providers' && course.provider !== provider) || (level !== 'All levels' && course.level !== level)) return false
    const matchingCertificates = courseCertificates.filter(certificate => certificate.pathId === course.id)
    const matchesSearch = !normalizedSearch || `${course.name} ${course.provider} ${course.credentials?.map(credential => `${credential.name} ${credential.code}`).join(' ') ?? ''} ${matchingCertificates.map(certificate => `${certificate.courseName} ${certificate.certificateNumber}`).join(' ')}`.toLowerCase().includes(normalizedSearch)
    return matchesSearch
  }).sort((a, b) => {
    const order = (course: Certification) => course.id === progress?.activePathId ? 0 : hasStartedCourse(course) ? 1 : 2
    return order(a) - order(b) || catalog.indexOf(a) - catalog.indexOf(b)
  })
  const topicState = path && topic && progress ? topicStatus(progress, path.id, topic.id) : 'Not started'
  const topicIndex = path && topic ? path.topics.findIndex(item => item.id === topic.id) : -1
  const nextTopic = path && topicIndex >= 0 ? path.topics[topicIndex + 1] : undefined
  const readingTopicIndex = readingSection && topic ? readingSection.topic_ids.indexOf(topic.id) : -1
  const previousTopicId = readingTopicIndex > 0 ? readingSection?.topic_ids[readingTopicIndex - 1] : undefined
  const nextConceptReading = (() => {
    if (!path || !topic || !progress || !readingConcept || !readingSection) return undefined
    if (completesConceptOnRead) {
      const page: LearningPage = { course: path, concept: readingConcept, section: readingSection, view: 'quiz' }
      return { page, label: 'Finish and take quiz' }
    }
    const ids = readingSection.topic_ids
    const next = path.topics.find(item => item.id === ids[readingTopicIndex + 1])
    if (next) return { page: topicPage(path, next), label: 'Next topic' }
    const ready = ids.every(id => id === topic.id || topicIsRead(path, id, progress))
    if (!ready) return undefined
    const page: LearningPage = { course: path, concept: readingConcept, section: readingSection, view: 'quiz' }
    return { page, label: 'Take quiz' }
  })()
  const nav = (s: Screen) => {
    if (examLocation.current) return
    if (s === 'catalog') {
      if (screen === 'dashboard' && route === '/') {
        document.getElementById('learn-explore-catalog')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      } else {
        exploreCoursesScroll.current = true
        setScreen('dashboard')
        if (route !== '/') navigate('/')
      }
      return
    }
    if (s !== 'mock-test') setCourseExamPathId('')
    setChatOpen(false)
    setScreen(s)
    const path = screenPaths[s]
    if (path && route === path) pageScrollRegion.current?.scrollTo({ top: 0 })
    else if (path) navigate(path)
    else if (route !== '/') navigate('/')
    else pageScrollRegion.current?.scrollTo({ top: 0 })
  }

  const openChallenge = (id: string, activeDuel = false) => {
    if (examLocation.current) return
    const destination = activeDuel ? 'active-users' : 'challenges'
    setChatOpen(false)
    setChallengePrefill(null)
    setScreen(destination)
    navigate(`${screenPaths[destination]}/${encodeURIComponent(id)}`)
  }

  const openLearnerProfile = (key: string, isMe = false) => { if (isMe) { nav('profile'); return }; setChatOpen(false); setScreen('learner-profile'); navigate(`/learners/${encodeURIComponent(key)}`) }
  const continueWithAccount = (user: AccountUser) => { sessionRestore.current?.abort(); setAuthReady(true); setSignedOutView('auto'); setScreen('dashboard'); try { localStorage.removeItem('cloudpath-pending-logout') } catch { /* The server session still identifies the signed-in account. */ } setAccount(user); setError(''); if (user.is_admin) { navigate('/admin'); setLoading(false) } else { const routedScreen = screenForPath(route); const target = learningRoute || previewCourseId || routedScreen || learnerProfileRoute || ['/subscribe', '/test-history'].includes(route) ? route : '/'; navigate(target); if (routedScreen) setScreen(routedScreen); if (learnerProfileRoute) setScreen('learner-profile'); void reload(user) } }
  const refreshDeviceLessons = async () => {
    if (!offlineLearnerId) return
    const rows = await listOfflineLessons(offlineLearnerId)
    setOfflineLessonRows(rows); setOfflineLessonIds(rows.map(row => row.topicId)); setOfflineLessonCount(rows.length)
  }
  const clearAccount = () => {
    sessionRestore.current?.abort()
    ++reloadRequest.current
    ++dashboardRequest.current
    setSectionReward(null)
    // Published lesson copies remain on the device. Only authenticated state is cleared.
    setAccount(null); setLearnerId(''); setProgress(null); setCatalog([])
    setCourseCertificates([]); setExternalCertifications([]); setCredentialRecommendations([]); setDashboardData(null)
    setScreen('dashboard'); setChallengePrefill(null); setChatOpen(false); setChatPrompt(null); setAiUsage(null); setAiUsageError(''); setError('')
    setSignedOutView('auto'); setAuthReady(true); setLoading(false)
  }
  const signOut = async () => { try { localStorage.setItem('cloudpath-pending-logout', 'true') } catch { /* Authentication still clears if browser storage is unavailable. */ } navigate('/'); clearAccount(); try { await api.logout(); localStorage.removeItem('cloudpath-pending-logout') } catch { /* The next launch retries server sign-out before restoring this session. */ } }
  const deleteAccount = async (confirmation: string) => {
    if (account?.sign_in_provider === 'google') await api.deleteGoogleAccount(confirmation)
    else await api.deleteAccount(confirmation)
    await clearOfflineLessons(account!.learner_id).catch(() => {})
    try { localStorage.removeItem('cloudpath-offline-learner') } catch { /* Local device cleanup is best effort after server deletion. */ }
    setOfflineLearnerId(''); setOfflineLessonRows([]); setOfflineLessonIds([]); setOfflineLessonCount(0)
    navigate('/'); clearAccount()
  }

  const premiumActive = aiUsage?.premium_active === true &&
    (!aiUsage.premium_expires_at || Date.parse(aiUsage.premium_expires_at) > Date.now())
  const premiumAccess = aiUsage ? premiumActive : undefined
  const emailedDump = new URLSearchParams(locationHash.slice(1)).get('dump-download')
  if (route === '/practice-arena' && emailedDump) return <GuestDumpDownload token={emailedDump}/>
  if (route === '/admin/invite') return <AdminInvitation/>
  if (authReady && !account && offlineLearnerId && (signedOutView === 'offline' || (signedOutView === 'auto' && !online && offlineLessonCount > 0))) return <DeviceLessonLibrary learnerId={offlineLearnerId} onSignIn={() => setSignedOutView('signin')} onRemoved={() => { void refreshDeviceLessons().catch(() => {}) }}/>
  if (authReady && route === '/admin') {
    if (!account) return <LoginScreen onContinue={continueWithAccount} offlineLessonCount={offlineLessonCount} onOpenOffline={() => setSignedOutView('offline')}/>
    if (!account.is_admin) { navigate('/'); return <AppLoadingScreen message="Returning to your learning space…" /> }
    return <Suspense fallback={<AppLoadingScreen message="Opening admin tools…" />}><AdminArea user={account} onLogout={() => void signOut()} onLearner={() => nav('dashboard')}/></Suspense>
  }
  if (!account) {
    const isPublicDiscussion = Boolean(discussionRoute) || route === '/discuss'
    const publicRoute = ['/', PUBLIC_COURSES_PATH, '/leaderboard', '/certifications', '/practice-arena'].includes(route) || isPublicDiscussion
    const publicSection = previewCourseId ? 'preview'
      : !authReady && !publicRoute ? 'session'
      : route === '/' ? 'home'
      : route === '/leaderboard' ? 'leaderboard'
      : route === '/certifications' ? 'certifications'
      : route === '/practice-arena' ? 'practice'
      : isPublicDiscussion ? 'discuss' : 'learn'
    const authMode = new URLSearchParams(window.location.search).get('auth_mode')
    const initialAuth = !authReady ? null
      : route === '/register' || authMode === 'signup' ? 'signup'
      : learningRoute || ['/login', '/subscribe', '/test-history'].includes(route) ? 'signin' : null
    return <PublicLanding
      section={publicSection}
      previewCourseId={previewCourseId}
      scrollRegion={pageScrollRegion}
      online={online}
      examFocused={examFocused}
      onExamFocus={handleExamFocus}
      questionId={discussionRoute?.[1] ?? ''}
      authPending={!authReady && pendingSignOut}
      onNavigate={id => navigate(id ? `/discussions/${encodeURIComponent(id)}` : '/discussions')}
      onPageNavigate={navigate}
      onCoursePath={rememberPublicCourse}
      initialAuth={initialAuth}
      onCloseAuth={() => {
        rememberPublicCourse('')
        if (route === '/login' || route === '/register') navigate('/')
      }}
      onContinue={continueWithAccount}
      CertificationPathsView={CertificationPaths}
    />
  }
  if (route === '/subscribe') return <PremiumSubscription onBack={() => { navigate('/'); setScreen('dashboard') }} returnToReview={premiumReturnLink()} onSubscriptionChanged={refreshSubscriptionAccess}/>
  if (route === '/test-history') return <Suspense fallback={<AppLoadingScreen message="Opening exam history…" />}><PremiumAssessmentHistory premiumAccess={premiumAccess} reviewTokensRemaining={aiUsage?.review_tokens_remaining} onBack={() => nav('mock-test')} onUsageChanged={() => { void refreshAiUsage(account.learner_id) }}/></Suspense>
  const needsLearningData = screen === 'dashboard' || screen === 'profile' || learningRoute
  const avatarAiEnabled = premiumActive && online && aiUsage?.avatar_ai_enabled === true
  const avatarAiMessage = premiumAccess === undefined ? 'Checking cartoon generation access…'
    : !premiumAccess ? 'AI cartoon generation is included with Premium.'
    : aiUsage?.avatar_generations_remaining === 0 ? 'Your daily cartoon generation allowance is used.'
    : 'Cartoon generation is temporarily unavailable.'
  const readingUpgrade = !premiumActive && aiUsage?.block_reason === 'AI_TOKEN_LIMIT_REACHED'
  const aiEnabled = aiUsage?.ai_enabled === true && !aiUsageError && online
  const aiBlockMessage = !online ? 'Study help requires an internet connection.' : aiUsageError || (aiUsage ? aiUnavailableMessage(aiUsage) : 'Checking study help…')
  const finishingCourse = screen === 'quiz' && result?.passed && path && (earnedCertificate(courseCertificates, path.id) || progress && isCourseComplete(path))
  const isReadingScreen = screen === 'lesson' || screen === 'quiz' && !finishingCourse
  return <AdventureProvider key={account.id} online={online} streak={dashboardData?.weekly_streak?.current_streak_days ?? 0}>
    <CartoonProvider learnerId={account.learner_id} premiumActive={premiumAccess} generationsRemaining={aiUsage?.avatar_generations_remaining} aiEnabled={avatarAiEnabled} aiBlockMessage={avatarAiMessage} onAiUsageChanged={() => { void refreshAiUsage(account.learner_id) }}>
    <AdventureShell scrollRegion={pageScrollRegion} screen={screen} examFocused={examFocused} premiumAccess={premiumAccess} weeklyStreak={dashboardData?.weekly_streak ?? null} streakError={dashboardError} onRefreshStreak={() => loadDashboard(account.learner_id, pathId)} reading={isReadingScreen || screen === 'offline' && !!offlineReadingTopic} name={displayName} catalog={catalog} pathId={path?.id ?? pathId} onNavigate={nav} onOpenSubscription={() => navigate('/subscribe')} onLogout={() => void signOut()} online={online}
      notifications={<ChallengeNotifications key={account.learner_id} learnerId={account.learner_id} online={online} onProfile={openLearnerProfile} onOpen={openChallenge}/> }>
        {needsLearningData && !progress && <section>
          <PageIntro compact eyebrow="" title={screen === 'dashboard' ? 'Courses' : screen === 'profile' ? 'Your profile' : 'Course'} />
          {error ? <div className="empty-state" role="alert">
            <Cloud size={28} />
            <h3>Learning data is temporarily unavailable</h3>
            <p>{error}</p>
            <button className="button primary" onClick={() => void reload()}>Try again</button>
          </div> : <AppLoadingScreen inline message={screen === 'dashboard' ? 'Loading your courses…' : 'Loading your learning data…'} />}
        </section>}
        {needsLearningData && progress && error && <div className="feature-note" role="status">
          {error} <button type="button" className="text-link" onClick={() => void reload()}>Try again</button>
        </div>}
        {previewCourseId && progress && <AppLoadingScreen inline message="Opening your course…" />}
        {screen === 'dashboard' && !previewCourseId && path && progress && <>{hasMyCourses && <AdventureDashboard path={path} catalog={catalog} onPath={choosePath} onResume={id => choosePath(id, true)} progress={progress} certificates={courseCertificates} error={dashboardError} onNavigate={nav} recommendations={credentialRecommendations}/>}<section id="learn-explore-catalog" className={`catalog-screen learn-explore-catalog${!hasMyCourses ? ' is-first-section' : credentialRecommendations.length ? ' has-recommendations' : ''}`}><Catalog certificates={courseCertificates} items={filtered} providers={[...new Set(catalog.map(item => item.provider))].sort()} provider={provider} level={level} search={search} setProvider={setProvider} setLevel={setLevel} setSearch={setSearch} onPath={choosePath} progress={progress} refreshing={catalogRefreshing} error={catalogError} onRetry={() => void refreshCatalog()}/></section></>}
        {screen === 'dashboard' && !previewCourseId && progress && !path && <section id="learn-explore-catalog" className="catalog-screen empty-learning-home">
          <PageIntro compact eyebrow="YOUR LEARNING SPACE" title={catalogRefreshing ? 'Loading courses…' : catalogError ? 'Could not load courses' : 'No courses available right now'} description={catalogError || (catalogRefreshing ? undefined : 'New courses will appear here when they are published.')} icon={BookOpen}/>
          <div className="empty-state"><BookOpen size={28}/><h3>{catalogRefreshing ? 'Checking for courses…' : catalogError ? 'Courses are temporarily unavailable' : 'Your course list is empty'}</h3>
            <div className="empty-learning-actions">
              <button type="button" className="button primary" disabled={catalogRefreshing} onClick={() => void refreshCatalog()}>{catalogError ? 'Try again' : 'Refresh courses'}</button>
              <button type="button" className="button subtle-button" onClick={() => nav('certification-paths')}>Browse certification paths <ArrowRight size={15}/></button>
              <button type="button" className="button subtle-button" onClick={() => nav('discussions')}>Answer community questions <ArrowRight size={15}/></button>
              <button type="button" className="text-link" onClick={() => nav('profile')}>View your profile</button>
            </div>
          </div>
        </section>}
        {screen === 'certification-paths' && <CertificationPaths certifications={externalCertifications} courses={catalog} onCoursePath={choosePath}/>}
        {learningRoute && progress && (!learningPage || learningLocked) && <div className="empty-state" role="status">
          <Map size={26}/><h3>{learningLocked ? 'This stop is locked' : 'Learning page unavailable'}</h3>
          <p>{learningLocked ? 'Complete the previous quiz to open this stop.' : 'This course or topic could not be found.'}</p>
          <button className="button primary" onClick={learningPage ? showCourseRoadmap : () => nav('dashboard')}>{learningPage ? 'Back to course' : 'All learning tracks'}</button>
        </div>}
        {screen === 'path' && learningPage && path && progress && !learningLocked && (learningPage.view === 'course'
          ? <PathView path={path} progress={progress} courseComplete={isCourseComplete(path)}
              hasCertificate={!!earnedCertificate(courseCertificates, path.id)} onViewCertificate={() => nav('profile')}
              onTopic={openTopic} onOpen={openStudy} onBack={backToLearningParent} />
          : learningPage.concept && <ConceptStudy key={learningPage.concept.id} course={path} concept={learningPage.concept} selectedSection={learningPage.section}
                progress={progress} hasCertificate={!!earnedCertificate(courseCertificates, path.id)} onBack={showCourseRoadmap}
                onNextConcept={followingConcept && conceptIsMastered(path, learningPage.concept, progress) &&
                  conceptIsUnlocked(path, followingConcept, progress) ? openNextConcept : undefined}
                onSelect={section => openStudy({ course: path, concept: learningPage.concept, section, view: 'section' }, true)}
                onTopic={item => openStudy(topicPage(path, item))} />)}
        {learningPage?.view === 'course' && path && progress && isCourseComplete(path) && !earnedCertificate(courseCertificates, path.id) && <CourseCompletionScreen key={path.id} learnerId={learnerId} path={path} onIssued={certificate => setCourseCertificates(current => [certificate, ...current.filter(item => item.pathId !== certificate.pathId)])} onView={() => nav('profile')} onRead={showCourseRoadmap}/>}
        {readingTopicId && online && !loadedTopic && <div className="empty-state">
          {lessonDetailError ? <><p role="alert">{lessonDetailError}</p><button type="button" className="button subtle-button" onClick={() => setLessonDetailRetry(value => value + 1)}>Try again</button></> : <p role="status">Loading lesson…</p>}
          <button type="button" className="back-link" onClick={backToLearningParent}><ArrowLeft size={16}/> Back to course</button>
        </div>}
        {screen === 'lesson' && !learningLocked && (!online || loadedTopic) && path && topic && progress && <Lesson key={`${path.id}:${topic.id}`} path={path} topic={topic} online={online} status={topicState} offlineSaved={offlineLessonIds.includes(topic.id)} offlineSaving={offlineSavingId === topic.id} offlineUpdatedAt={offlineLessonRows.find(row => row.topicId === topic.id)?.updatedAt ?? null} offlineError={offlineSaveError} onSaveOffline={async () => { setOfflineSavingId(topic.id); setOfflineSaveError(''); try { const completeTopic = loadedTopic ? topic : await getTopic(path.id, topic.id); const savedLesson = await saveOfflineLesson(learnerId, path, completeTopic); setOfflineLessonRows(rows => [savedLesson, ...rows.filter(row => row.topicId !== topic.id)]); setOfflineLessonIds(ids => ids.includes(topic.id) ? ids : [...ids, topic.id]); setOfflineLessonCount(count => offlineLessonIds.includes(topic.id) ? count : count + 1); setNotice('Lesson saved on this device for offline access') } catch (reason) { setOfflineSaveError(reason instanceof Error ? reason.message : 'Could not save this lesson offline.') } finally { setOfflineSavingId('') } }} aiEnabled={aiEnabled} aiBlockMessage={aiBlockMessage} readingUpgrade={readingUpgrade} readingTokensRemaining={aiUsage?.included_tokens_remaining} setSimpleOpen={setSimpleOpen} chatOpen={chatOpen} chatWidth={chatWidth} setChatWidth={setChatWidth} onAiUsageChanged={() => { void refreshAiUsage(learnerId) }} onExplainSimply={() => { if (!aiEnabled) return; setChatPrompt(current => ({ id: (current?.id ?? 0) + 1, topicId: topic.id, prompt: `Please explain “${topic.title}” in simple English. Use short sentences, avoid jargon, and include one everyday analogy and example. Keep the explanation encouraging and easy for a beginner to understand.` })); setChatOpen(true) }} onRealWorldExample={() => { if (!aiEnabled) return; setChatPrompt(current => ({ id: (current?.id ?? 0) + 1, topicId: topic.id, prompt: `Explain “${topic.title}” with one clear real-world example. Start with a short plain-English definition, then describe a familiar situation and connect each part of it to the cloud concept. Avoid jargon and keep it beginner-friendly.` })); setChatOpen(true) }} initialPrompt={chatPrompt?.topicId === topic.id ? chatPrompt : null} onChatClose={() => setChatOpen(false)} onBack={backToLearningParent} onQuiz={startQuiz} reading={{ read: topicIsRead(path, topic.id, progress), busy: markingRead, onRead: () => void finishReading() }} conceptReading={readingConcept ? { title: readingSection?.title || readingConcept.title, topicIds: readingSection?.topic_ids ?? conceptTopicIds(readingConcept), onPrevious: previousTopicId ? () => openTopic(previousTopicId) : undefined, next: nextConceptReading ? { label: nextConceptReading.label, opensQuiz: nextConceptReading.page.view === "quiz", onClick: () => void finishReading(nextConceptReading.page) } : undefined } : undefined} onNext={nextTopic ? () => openTopic(nextTopic.id) : undefined} />}
        {screen === 'quiz' && progress && !learningLocked && path && quizTopic && (quizLoadRoute !== route
          ? <div className="loading"><span>Loading published quiz…</span><div className="loading-bar"/></div>
          : quizError
            ? <div className="empty-state" role="alert"><ListChecks size={26}/>
                <h3>{quizQuestions.length > 0 && answers.length === quizQuestions.length ? 'Quiz submission failed' : 'Quiz unavailable'}</h3>
                <p>{quizError}</p>
                {quizQuestions.length > 0 && answers.length === quizQuestions.length && <button className="button primary" disabled={quizSubmitting} onClick={submitAnswer}>Retry submitting answers</button>}
                <button className="button subtle-button" onClick={backToLearningParent}>{quizConcept ? 'Back to concept' : 'Return to lesson'}</button>
              </div>
            : quizQuestions.length
              ? <AdventureQuiz key={route} topic={quizTopic} unit={quizConcept ? 'concept' : 'topic'} premiumActive={premiumAccess}
                  continueLabel={quizConcept ? (nextQuizSection || followingConcept ? 'Next concept' : 'Course roadmap') : undefined}
                  onAiUsageChanged={() => { void refreshAiUsage(account.learner_id) }} passMark={quizPassPercent}
                  qIndex={qIndex} selected={selected} setSelected={setSelected} result={result} review={answers}
                  busy={quizSubmitting} onBack={backToLearningParent} onSubmit={submitAnswer}
                  onRetry={() => { if (topic) void loadQuiz(path, topic, quizConcept) }}
                  onNext={() => {
                    if (quizConcept) { continueAfterConceptQuiz(); return }
                    const i = path.topics.findIndex(t => t.id === quizTopic.id)
                    const next = path.topics[i + 1]
                    if (next) openTopic(next.id)
                    else showCourseRoadmap()
                  }} />
              : <div className="loading"><span>Loading published quiz…</span><div className="loading-bar"/></div>)}
        {screen === 'learner-profile' && learnerProfileRoute && <LearnerProfileScreen key={learnerProfileRoute[1]} profileKey={learnerProfileRoute[1]} online={online} onOpen={openLearnerProfile} onOwn={() => nav('profile')} onBack={() => nav('leaderboard')}/>}
        {screen === 'profile' && progress && <Profile aiUsage={aiUsage} identity={<OwnFollowSummary compact premiumAccess={premiumAccess} key={account.learner_id} online={online} onOpen={openLearnerProfile} name={displayName} email={account.email} onNameChanged={name => setAccount(current => current ? { ...current, display_name: name } : current)} onSettings={() => nav('settings')}/>} offlineLessonCount={offlineLessonCount} onOffline={() => nav('offline')} online={online} catalog={catalog} progress={progress ?? EMPTY_LEARNER_PROGRESS} certificates={courseCertificates} externalCertifications={externalCertifications} learnerId={account.learner_id} overall={overall} onCertificationsChanged={async () => setExternalCertifications(recordList(await api.certifications(account.learner_id)))} onPath={choosePath} onExplore={() => nav('catalog')}/>}
        {screen === 'mock-test' && <PracticeTestSection onExamFocus={handleExamFocus} catalog={catalog} learnerId={account.learner_id} online={online} premiumActive={premiumAccess} onAiUsageChanged={() => { void refreshAiUsage(account.learner_id) }} finalExamPath={catalog.find(item => item.id === courseExamPathId) ?? null} onCertificateIssued={issueCertificate} onViewCertificates={() => nav('profile')} onBackToCourse={id => { setCourseExamPathId(''); if (id) choosePath(id); else nav('dashboard') }} />}
        {screen === 'offline' && <OfflineLessons learnerId={learnerId} onReadingChange={setOfflineReadingTopic} onRemoved={() => { void refreshDeviceLessons().catch(() => {}) }}/>}
        {screen === 'settings' && <Settings email={account.email} usesGoogle={account.sign_in_provider === 'google'} onDeleteAccount={deleteAccount}/>}
        {screen === 'leaderboard' && <CoinLeaderboard online={online} onProfile={openLearnerProfile} onChallenge={(courseId, person) => { setChallengePrefill({ courseId, person }); nav('challenges') }}/>}
        {screen === 'discussions' && <Discussions key={account.learner_id} online={online} questionId={discussionRoute?.[1] ?? ''} onNavigate={id => navigate(id ? `/discussions/${encodeURIComponent(id)}` : '/discussions')}/>}
        {(screen === 'challenges' || screen === 'active-users') && <ChallengesSection screen={screen} onNavigate={nav}>
          {screen === 'challenges' && <QuizChallenges prefill={challengePrefill} onPrefillHandled={() => setChallengePrefill(null)} learnerId={account.learner_id} online={online} openChallengeId={challengeOpenId} onOpen={openChallenge} onClose={() => nav('challenges')} premiumAccess={premiumAccess} aiEnabled={premiumActive && aiUsage?.review_ai_enabled === true}
            aiBlockMessage={aiUsage?.review_tokens_remaining === 0 ? 'Your daily AI explanation allowance is used.' : 'AI explanations are temporarily unavailable.'} onAiUsageChanged={() => { void refreshAiUsage(account.learner_id) }} onStudyCourse={courseId => courseId ? choosePath(courseId) : nav('catalog')}/>}
          {screen === 'active-users' && <ActiveUsers learnerId={account.learner_id} online={online} openChallengeId={challengeOpenId} onOpen={id => openChallenge(id, true)} onClose={() => nav('active-users')} onStudyCourse={choosePath}/>}
        </ChallengesSection>}

    {!examFocused && <LevelRewardCelebration learnerId={account.learner_id} online={online}/>}
    {!examFocused && screen === 'quiz' && quizLoadRoute === route && sectionReward && <SectionRewardCelebration reward={sectionReward}
      continueLabel={quizConcept && (nextQuizSection || followingConcept) ? 'Next concept' : undefined}
      onReview={() => setSectionReward(null)} onContinue={() => {
        const reward = sectionReward
        setSectionReward(null)
        coinsChanged()
        if (quizConcept) { continueAfterConceptQuiz(); return }
        if (reward.courseComplete) { showCourseRoadmap(); return }
        if (reward.nextTopicId) openTopic(reward.nextTopicId)
        else showCourseRoadmap()
      }} />}
    {notice && <div className="toast" role="status"><CheckCircle2 size={17}/>{notice}</div>}
    </AdventureShell>{!examFocused && <CartoonStudio/>}</CartoonProvider>
  </AdventureProvider>
}

function ProgressBar({ value, label }: { value: number; label: string }) { return <div className="progress-wrap"><div className="progress-track" role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${value}%` }}/></div><span className="progress-value">{value}%</span></div> }
function ProviderLogo({ provider }: { provider: Provider }) {
  if (provider === 'AWS') return <svg className="provider-logo aws-logo" viewBox="0 0 40 28" role="img" aria-label="AWS logo"><text x="3" y="17" fontSize="15" fontWeight="700" fill="currentColor" fontFamily="Arial, sans-serif">aws</text><path d="M7 22c8 5 19 5 27-1" fill="none" stroke="#f39a24" strokeWidth="2" strokeLinecap="round"/><path d="m30 18 4 2-3 3" fill="none" stroke="#f39a24" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/></svg>
  if (provider === 'Microsoft Azure') return <svg className="provider-logo azure-logo" viewBox="0 0 28 28" role="img" aria-label="Microsoft Azure logo"><path d="M13 3h8l-9 22H4z" fill="#0078d4"/><path d="M15 17h10l-2.5 6H12z" fill="#50e6ff"/></svg>
  if (provider !== 'Google Cloud') return <span className="provider-generic-mark" aria-label={`${provider} provider`}>{provider.trim().slice(0, 2).toUpperCase()}</span>
  return <svg className="provider-logo gcp-logo" viewBox="0 0 32 28" role="img" aria-label="Google Cloud logo"><path d="M10 21H7a6 6 0 0 1-.6-12A9 9 0 0 1 23 7" fill="none" stroke="#34a853" strokeWidth="4" strokeLinecap="round"/><path d="M23 7a8 8 0 0 1 2 13" fill="none" stroke="#4285f4" strokeWidth="4" strokeLinecap="round"/><path d="M25 20H14" fill="none" stroke="#fbbc04" strokeWidth="4" strokeLinecap="round"/><path d="M10 21h4" fill="none" stroke="#ea4335" strokeWidth="4" strokeLinecap="round"/></svg>
}
function CredentialLogo({ journey, exam, name }: { journey: CertificationJourney; exam: string; name: string }) {
  const subject = `${journey.role} ${journey.title} ${exam} ${name}`.toLowerCase()
  if (/\b(ai|artificial intelligence|machine learning|ml)\b/.test(subject)) return <span className="credential-mark credential-ai" aria-label="AI certification"><BrainCircuit size={17}/></span>
  if (/\b(data|database|analytics|fabric|databricks)\b/.test(subject)) return <span className="credential-mark credential-data" aria-label="Data certification"><Database size={17}/></span>
  return <span className={`credential-mark credential-${journey.provider === 'AWS' ? 'aws' : journey.provider === 'Microsoft Azure' ? 'azure' : journey.provider === 'Google Cloud' ? 'gcp' : 'other'}`}><ProviderLogo provider={journey.provider}/></span>
}

export function Catalog({ certificates, items, providers, provider, level, search, setProvider, setLevel, setSearch, onPath, progress, refreshing, error, onRetry }: { certificates: CourseCertificate[]; items: Certification[]; providers: string[]; provider: string; level: string; search: string; setProvider: (s: string) => void; setLevel: (s: string) => void; setSearch: (s: string) => void; onPath: (id: string) => void; progress: LearnerProgress | null; refreshing: boolean; error: string; onRetry: () => void }) {
  const durationMinutes = (duration: string) => {
    const matcher = /(\d+(?:\.\d+)?)\s*(minutes?|mins?|m|hours?|hrs?|h)\b/g
    let total = 0
    let match: RegExpExecArray | null
    while ((match = matcher.exec(duration.toLowerCase()))) {
      total += Number(match[1]) * (/^(h|hr|hrs|hour|hours)$/.test(match[2]) ? 60 : 1)
    }
    return total > 0 ? total : null
  }
  const formatDuration = (minutes: number) => {
    const rounded = Math.max(1, Math.round(minutes))
    const hours = Math.floor(rounded / 60)
    const remainder = rounded % 60
    return hours ? `${hours} hr${remainder ? ` ${remainder} min` : ''}` : `${rounded} min`
  }
  return <>
    <PageIntro compact eyebrow="DISCOVER SOMETHING NEW" title="Explore All Courses" description="Choose a certification path and build your skills one lesson at a time." icon={BookOpen}/>
    {error && <div className="catalog-load-error" role="alert">{error} <button type="button" className="text-link" onClick={onRetry}>Try again</button></div>}
    <section className="catalog-tools">
      <label className="search-field"><Search size={17}/><input aria-label="Search certifications" placeholder="Search paths…" value={search} onChange={e => setSearch(e.target.value)}/></label>
      <label className="select-field"><span className="sr-only">Filter by provider</span><select aria-label="Filter by provider" value={provider} onChange={e => setProvider(e.target.value)}><option>All providers</option>{providers.map(p => <option key={p}>{p}</option>)}</select></label>
      <label className="select-field"><span className="sr-only">Filter by level</span><select aria-label="Filter by level" value={level} onChange={e => setLevel(e.target.value)}><option>All levels</option>{[...new Set(items.map(item => item.level))].map(option => <option key={option}>{option}</option>)}</select></label>
    </section>
    {refreshing && !items.length ? <div className="loading"><span>Loading learning paths…</span></div> : items.length ? (
      <section className="catalog-grid">
        {items.map(course => {
          const { topicsRead, topicCount, complete, percent } = courseProgress(course, progress, !!earnedCertificate(certificates, course.id))
          const started = !!progress && hasCourseProgress(course, progress)
          const certificateCode = course.credentials?.find(credential => credential.code?.trim())?.code?.trim()
          const topicDurations = course.topics.map(topic => durationMinutes(topic.duration))
          const remainingDurations = topicDurations.filter((_, index) => !progress || !topicIsRead(course, course.topics[index].id, progress))
          const totalMinutes = topicDurations.every(value => value !== null)
            ? topicDurations.reduce<number>((sum, value) => sum + (value ?? 0), 0)
            : course.hours > 0 ? course.hours * 60 : null
          const remainingMinutes = complete || !remainingDurations.length || totalMinutes === null
            ? null
            : topicDurations.every(value => value !== null)
              ? remainingDurations.reduce<number>((sum, duration) => sum + (duration ?? 0), 0)
              : started
                ? totalMinutes * remainingDurations.length / Math.max(1, course.topics.length)
                : totalMinutes
          return <article className="catalog-card" key={course.id}>
            <div className="catalog-card-head">
              <span className={`provider-mark large catalog-course-logo${course.imageUrl ? ' has-image' : ''}`}>
                <CourseImage src={course.imageUrl} alt={course.imageAlt || `${course.name} logo`} fallback={<ProviderLogo provider={course.provider}/>}/>
              </span>
              <div className="catalog-card-badges">
                {certificateCode && <span className="level-pill catalog-code-pill">{certificateCode}</span>}
                <span className="level-pill">{course.level}</span>
              </div>
            </div>
            <h2>{course.name}</h2>
            {complete && <span className="course-completed-badge"><CheckCircle2 size={14}/>Completed</span>}
            <p>{course.description.replace(/ by studying the included topics\.?$/i, '.')}</p>
            <div className="catalog-card-footer">
              {remainingMinutes !== null && <div className="catalog-study-time"><Clock3 size={14}/><span>{started ? `Estimated time remaining · ${formatDuration(remainingMinutes)}` : `Estimated course time · ${formatDuration(remainingMinutes)}`}</span></div>}
              {started && <>
                <div className="catalog-progress-label"><span>Course progress</span><b>{topicsRead} of {topicCount} topics read</b></div>
                <div className="catalog-progress"><ProgressBar value={percent} label={`${course.name} progress`}/></div>
              </>}
              <button className="button card-button" onClick={() => onPath(course.id)}>{complete ? 'Review course' : started ? 'Continue learning' : 'Start learning'} <ArrowRight size={15}/></button>
            </div>
          </article>
        })}
      </section>
    ) : <div className="empty-state"><Search size={24}/><h3>No paths found</h3><p>No matching learning paths were found.</p><button className="button subtle-button" onClick={() => { setSearch(''); setProvider('All providers'); setLevel('All levels') }}>Clear filters</button></div>}
  </>
}

const roadMapPath = (points: { x: number; y: number }[]) => points.map((point, index) => {
  const x = point.x * 10, y = point.y * 3.6
  if (index === 0) return `M ${x} ${y}`
  const previous = points[index - 1]
  const middleX = (previous.x + point.x) * 5
  return `C ${middleX} ${previous.y * 3.6}, ${middleX} ${y}, ${x} ${y}`
}).join(' ')
const roadMapPoints = (count: number) => count <= 2 ? [{ x: 14, y: 65 }, { x: 86, y: 35 }] : count === 3 ? [{ x: 13, y: 66 }, { x: 50, y: 31 }, { x: 87, y: 66 }] : count === 4 ? [{ x: 12, y: 65 }, { x: 37, y: 31 }, { x: 63, y: 66 }, { x: 88, y: 32 }] : Array.from({ length: count }, (_, index) => ({ x: 10 + (index / Math.max(1, count - 1)) * 80, y: index % 2 ? 31 : 66 }))

type RoadmapArea = string
const journeyArea = (journey: CertificationJourney): RoadmapArea => journey.area || ''

type RecordedCredential = Record<string, any>
const normalizeCredential = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
const credentialMatchesStep = (credential: RecordedCredential, step: CertificationJourney['steps'][number]) => {
  if (credential.credential_id && step.credential_id && String(credential.credential_id) === String(step.credential_id)) return true
  const recordedCode = normalizeCredential(credential.exam_code ?? '')
  const stepCode = normalizeCredential(step.exam_code ?? '')
  if (recordedCode && stepCode && recordedCode === stepCode) return true
  const recordedName = normalizeCredential(credential.credential_name ?? '')
  const stepName = normalizeCredential(step.name)
  return !!recordedName && !!stepName && (recordedName === stepName || recordedName.includes(stepName) || stepName.includes(recordedName))
}

async function loadCertificationJourneys() {
  const limit = 100
  const journeys: ApiRecord[] = []
  for (let offset = 0; ; offset += limit) {
    const page = await api.journeys({ limit, offset })
    journeys.push(...page)
    if (page.length < limit) return journeys
  }
}

function CertificationPaths({ certifications, courses, onCoursePath, courseActionLabel = 'Start in-app course' }: { certifications: RecordedCredential[]; courses: Pick<Certification, 'id' | 'provider' | 'name' | 'credentials'>[]; onCoursePath: (pathId: string) => void; courseActionLabel?: string }) {
  const [selectedProvider, setSelectedProvider] = useState<Provider>('')
  const [view, setView] = useState<'paths' | 'credentials'>('paths')
  const [selectedArea, setSelectedArea] = useState<RoadmapArea>('')
  const [selectedJourneyId, setSelectedJourneyId] = useState('')
  const [journeySearch, setJourneySearch] = useState('')
  const [activeStepIndex, setActiveStepIndex] = useState(0)
  const stepHeading = useRef<HTMLHeadingElement>(null)
  const [apiJourneys, setApiJourneys] = useState<CertificationJourney[]>([])
  const [journeyError, setJourneyError] = useState('')
  const [journeysLoading, setJourneysLoading] = useState(true)
  useEffect(() => {
    let revision = 0
    const refresh = async () => {
      const request = ++revision
      try {
        const [providerRows, rows] = await Promise.all([api.providers(), loadCertificationJourneys()])
        if (request !== revision) return
        const names = new globalThis.Map<string, string>(providerRows.map(provider => [provider.id, provider.name]))
        const mapped = rows.map(journey => ({
          id: journey.id,
          provider: names.get(journey.provider_id) ?? journey.provider ?? journey.provider_id ?? 'Unknown provider',
          area: journey.area ?? journey.credential_area ?? '',
          role: journey.role,
          title: journey.title,
          summary: journey.summary ?? '',
          steps: (journey.steps ?? []).map((step: ApiRecord) => ({ ...step, credential_id: step.credential_id ?? null, name: step.credential_name ?? step.name ?? step.exam ?? 'Certification', exam: step.exam ?? credentialCode(step), note: step.note ?? '', url: step.url ?? '' })),
        })).filter(journey => journey.steps.length > 0)
        setApiJourneys(mapped)
        setJourneyError('')
      } catch (error) {
        if (request === revision) setJourneyError(error instanceof Error ? error.message : 'Could not load certification journeys.')
      } finally {
        if (request === revision) setJourneysLoading(false)
      }
    }
    void refresh()
    window.addEventListener('cloudpath:content-updated', refresh)
    return () => {
      revision++
      window.removeEventListener('cloudpath:content-updated', refresh)
    }
  }, [])
  useEffect(() => {
    const current = apiJourneys.filter(journey => journey.provider === selectedProvider)
    if (current.length && (!selectedArea || current.some(journey => journeyArea(journey) === selectedArea))) return
    const requested = new URLSearchParams(window.location.search).get('roadmap')
    const next = current[0] ?? apiJourneys.find(journey => journey.id === requested) ?? apiJourneys[0]
    if (!next) return
    setSelectedProvider(next.provider)
    setSelectedArea(journeyArea(next))
    setSelectedJourneyId(next.id)
  }, [apiJourneys, selectedProvider, selectedArea])
  const recordedCredentials = certifications
  const providers = [...new Set(apiJourneys.map(journey => journey.provider))].sort((a, b) => a.localeCompare(b))
  const providerJourneysAll = apiJourneys.filter(journey => journey.provider === selectedProvider)
  const roadmapAreas = [...new Set(providerJourneysAll.map(journeyArea).filter(Boolean))]
  const normalizedJourneySearch = journeySearch.trim().toLowerCase()
  const providerJourneys = providerJourneysAll.filter(journey => {
    if (!normalizedJourneySearch) return true
    const steps = journey.steps.map(step => `${step.name} ${step.exam} ${step.exam_code ?? ''}`).join(' ')
    return `${journey.role} ${journey.title} ${journey.summary} ${journeyArea(journey)} ${steps}`.toLowerCase().includes(normalizedJourneySearch)
  })
  let highlightedArea = selectedArea
  if (normalizedJourneySearch) {
    const matchingAreas = new Set(providerJourneys.map(journeyArea))
    highlightedArea = matchingAreas.size === 1 ? [...matchingAreas][0] : ''
  }
  const journeys = providerJourneys.filter(journey => normalizedJourneySearch || !selectedArea || journeyArea(journey) === selectedArea)
  const selectedJourney = journeys.find(journey => journey.id === selectedJourneyId) ?? journeys[0]
  const completed = selectedJourney ? selectedJourney.steps.flatMap((step, index) => recordedCredentials.some(credential => credentialMatchesStep(credential, step)) ? [index] : []) : []
  const requiredSteps = selectedJourney?.steps.filter(step => !step.optional) ?? []
  const requiredCompletedCount = requiredSteps.filter(step => recordedCredentials.some(credential => credentialMatchesStep(credential, step))).length
  const progressTotal = requiredSteps.length || selectedJourney?.steps.length || 0
  const nextStep = selectedJourney?.steps.findIndex((step, index) => !step.optional && !completed.includes(index)) ?? -1
  const optionalFoundationIndex = selectedJourney?.steps.findIndex((step, index) => step.optional && !completed.includes(index)) ?? -1
  useEffect(() => {
    if (!selectedJourney) return
    const firstStep = requiredCompletedCount < requiredSteps.length && optionalFoundationIndex >= 0
      ? optionalFoundationIndex
      : nextStep < 0 ? Math.max(0, selectedJourney.steps.length - 1) : nextStep
    setActiveStepIndex(firstStep)
  }, [selectedJourney?.id, nextStep, optionalFoundationIndex, requiredCompletedCount, requiredSteps.length])
  const mapPoints = selectedJourney ? roadMapPoints(selectedJourney.steps.length) : []
  const mapPath = roadMapPath(mapPoints)

  const openStep = (index: number) => {
    setActiveStepIndex(index)
    requestAnimationFrame(() => stepHeading.current?.focus())
  }

  const changeProvider = (name: Provider) => {
    const next = apiJourneys.find(journey => journey.provider === name)
    setSelectedProvider(name)
    setJourneySearch('')
    if (next) { setSelectedJourneyId(next.id); setSelectedArea(journeyArea(next)); setActiveStepIndex(0) } else { setSelectedJourneyId(''); setSelectedArea('') }
    setView('paths')
  }
  const changeArea = (area: RoadmapArea) => {
    setJourneySearch('')
    setSelectedArea(area)
    const next = providerJourneysAll.find(journey => journeyArea(journey) === area)
    if (next) { setSelectedJourneyId(next.id); setActiveStepIndex(0) }
  }
  return <div className="certification-paths-page">
    <header className="certification-paths-heading"><h1>Certification paths</h1></header>
    {journeyError && <div className="empty-state" role="alert"><p>{journeyError}</p></div>}
    {journeysLoading ? <div className="cert-path-loading" role="status"><span className="cert-path-spinner"/><span>Loading certification paths…</span></div> : <>
    <div className="certification-paths-navigation">
      <div className="certification-paths-toolbar">
        {providers.length > 0 && <div className="provider-switch" role="group" aria-label="Cloud provider">
          {providers.map(name => <button key={name} type="button" className={selectedProvider === name ? 'selected' : ''} aria-pressed={selectedProvider === name} onClick={() => changeProvider(name)}>
            <span className="provider-mark" aria-hidden="true"><ProviderLogo provider={name}/></span><span>{name}</span>
          </button>)}
        </div>}
        <div className="credential-view-switch" role="group" aria-label="Certification view">
          <button type="button" aria-pressed={view === 'paths'} className={view === 'paths' ? 'active' : ''} onClick={() => setView('paths')}>Roadmaps</button>
          <button type="button" aria-pressed={view === 'credentials'} className={view === 'credentials' ? 'active' : ''} onClick={() => setView('credentials')}>Credentials</button>
        </div>
      </div>
      {view === 'paths' && roadmapAreas.length > 0 && <div className="roadmap-area-picker" role="group" aria-label="Filter by learning area">
        {roadmapAreas.map(area => {
          const active = highlightedArea === area
          return <button key={area} type="button" aria-pressed={active} className={active ? 'active' : ''} onClick={() => changeArea(area)}>{area}</button>
        })}
      </div>}
    </div>
    {view === 'credentials' ? <CredentialDirectory provider={selectedProvider} courses={courses} onCoursePath={onCoursePath} courseActionLabel={courseActionLabel}/> : <>
      {providerJourneysAll.length > 0 && <div className="roadmap-role-heading">
        <h2>Choose a roadmap</h2>
        <label className="search-field roadmap-search">
          <Search size={19} aria-hidden="true"/>
          <input type="search" aria-label="Search roadmaps" placeholder="Search roles or exam codes…" value={journeySearch} onChange={event => setJourneySearch(event.target.value)}/>
        </label>
      </div>}
      {!journeys.length ? <div className="cert-path-empty" role="status"><h3>{normalizedJourneySearch ? 'No matching roadmaps' : `No ${selectedProvider} roadmaps yet`}</h3>{normalizedJourneySearch && <p>Try another role, exam code, or certification name.</p>}</div> : <>
      <div className="roadmap-goal-picker" role="group" aria-label="Choose your certification goal">{journeys.map(journey => <button key={journey.id} className={selectedJourney?.id === journey.id ? 'active' : ''} aria-pressed={selectedJourney?.id === journey.id} onClick={() => { setSelectedJourneyId(journey.id); setActiveStepIndex(0) }}><span className="goal-picker-icon"><CredentialLogo journey={journey} exam={journey.steps[0].exam} name={journey.steps[0].name}/></span><span className="goal-picker-text"><b>{journey.role}</b>{journey.steps[0].exam && <small>{journey.steps[0].exam}</small>}</span><span className="goal-picker-check">{selectedJourney?.id === journey.id ? <Check size={14}/> : <ChevronRight size={14}/>}</span></button>)}</div>

      {selectedJourney && <>

        <section className="roadmap-detail" key={selectedJourney.id}><div className="roadmap-detail-heading"><div><h2>{selectedJourney.title}</h2>{selectedJourney.summary && <p>{selectedJourney.summary}</p>}</div><div className="roadmap-completion"><b>{requiredCompletedCount}/{progressTotal}</b><span>required steps complete</span><div className="roadmap-completion-track"><span style={{ width: `${progressTotal ? Math.round((requiredCompletedCount / progressTotal) * 100) : 0}%` }}/></div></div></div>
          <div className={`roadmap-map-scene${selectedJourney.steps.length > 4 ? ' many-stops' : ''}`} data-step-count={selectedJourney.steps.length}><span className="map-cloud map-cloud-one"/><span className="map-cloud map-cloud-two"/><span className="map-hill map-hill-one"/><span className="map-hill map-hill-two"/><span className="map-start-flag">START</span><span className="map-goal-flag">GOAL</span>
            <svg className="roadmap-map-svg" viewBox="0 0 1000 360" preserveAspectRatio="none" aria-hidden="true"><path className="map-road-shadow" d={mapPath}/><path className="map-road-edge" d={mapPath}/><path className="map-road-bed" d={mapPath}/><path className="map-road-progress" d={mapPath} pathLength="100" strokeDasharray="100" strokeDashoffset={100 - Math.round((requiredCompletedCount / Math.max(1, progressTotal)) * 100)}/><path className="map-road-dashes" d={mapPath}/></svg>
            {selectedJourney.steps.map((step, index) => {
              const point = mapPoints[index]
              const isDone = completed.includes(index)
              const isCurrent = index === nextStep
              const status = isDone ? 'Complete' : isCurrent ? 'Next required step' : step.optional ? 'Optional' : ''
              return <button
                key={step.id ?? index}
                type="button"
                className={`roadmap-map-stop ${isDone ? 'done' : ''} ${isCurrent ? 'current' : ''} ${step.optional ? 'optional' : ''} ${activeStepIndex === index ? 'focused' : ''}`}
                style={{ left: `${point.x}%`, top: `${point.y}%`, '--stop-delay': `${180 + index * 110}ms` } as React.CSSProperties}
                aria-pressed={activeStepIndex === index}
                aria-label={[`Step ${index + 1}: ${step.name}`, step.exam, status].filter(Boolean).join(', ')}
                onClick={() => openStep(index)}
              >
                <span className="map-stop-pin">{isDone ? <Check size={16}/> : String(index + 1).padStart(2, '0')}</span>
                <span className="map-stop-copy">
                  {status && <i className={step.optional && !isDone ? 'map-step-optional-tag' : undefined}>{status}</i>}
                  <b>{step.name}</b>
                  {step.exam && <small>{step.exam}</small>}
                </span>
              </button>
            })}
          </div>
          {selectedJourney.steps[activeStepIndex] && (() => {
            const step = selectedJourney.steps[activeStepIndex]
            const credential = recordedCredentials.find(item => credentialMatchesStep(item, step))
            const isDone = !!credential
            const isCurrent = activeStepIndex === nextStep
            const stepIdentity = [step.exam_code ?? '', step.name].map(normalizeCredential).filter(Boolean)
            const matchingCourse = courses.find(course => {
              if (normalizeCredential(course.provider) !== normalizeCredential(selectedJourney.provider)) return false
              if (step.credential_id && course.credentials?.some(item => item.id === step.credential_id)) return true
              const courseIdentity = [course.name, ...(course.credentials ?? []).flatMap(item => [item.code, item.name])].map(value => normalizeCredential(value ?? '')).filter(Boolean)
              return courseIdentity.some(identity => stepIdentity.includes(identity))
            })
            const status = isDone ? 'Certified' : isCurrent ? 'Next required step' : step.optional ? 'Optional' : 'Required'
            const earnedAt = credential?.earned_at ?? credential?.issued_at
            const note = credential
              ? `${credential.verification_status ?? credential.verification ?? 'Recorded'} · ${credential.source_status ?? credential.source ?? 'Learner account'}${earnedAt ? ` · earned ${new Date(earnedAt).toLocaleDateString()}` : ''}.`
              : step.note
            const canSkip = step.optional && !isDone && nextStep >= 0

            return <article key={step.id ?? activeStepIndex} className="roadmap-step-detail">
              <div className="roadmap-step-detail-icon"><CredentialLogo journey={selectedJourney} exam={step.exam} name={step.name}/></div>
              <div className="roadmap-step-detail-copy">
                <div className="roadmap-step-detail-eyebrow">Step {activeStepIndex + 1} of {selectedJourney.steps.length}</div>
                <h3 ref={stepHeading} tabIndex={-1}>{step.name} {step.exam && <small>{step.exam}</small>}</h3>
                {note && <p>{note}</p>}
                {(matchingCourse || step.url || canSkip) && <div className="roadmap-step-links">
                  {matchingCourse ? <button type="button" className="roadmap-step-course-link" onClick={() => onCoursePath(matchingCourse.id)}><BookOpen size={15}/>{courseActionLabel}<ArrowRight size={14}/></button> : step.url ? <a className="roadmap-step-official-link" href={step.url} target="_blank" rel="noreferrer">Official certification details<ArrowRight size={14}/></a> : null}
                  {canSkip && <button type="button" className="roadmap-step-skip" onClick={() => openStep(nextStep)}>Skip to required step</button>}
                </div>}
              </div>
              <div className="roadmap-step-detail-action"><span className={`roadmap-status ${isDone ? 'complete' : isCurrent ? 'in-progress' : step.optional ? 'optional' : ''}`}>{status}</span></div>
            </article>
          })()}
        </section>
      </>}</>}
    </>}
    </>}
  </div>
}

function CredentialDirectory({ provider, courses, onCoursePath, courseActionLabel }: { provider: Provider; courses: Pick<Certification, 'id' | 'provider' | 'name' | 'credentials'>[]; onCoursePath: (pathId: string) => void; courseActionLabel: string }) {
  const [query, setQuery] = useState('')
  const [level, setLevel] = useState('')
  const [area, setArea] = useState('')
  const [status, setStatus] = useState('')
  const [items, setItems] = useState<any[]>([])
  const [pathways, setPathways] = useState<any[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let active = true
    setBusy(true)
    void api.providers().then(rows => {
      const found = recordList(rows).find((item: any) => String(item.name).toLowerCase() === provider.toLowerCase() || (provider === 'Microsoft Azure' && /azure|microsoft/i.test(item.name)))
      if (!found) throw new Error(`No ${provider} catalog is available.`)
      return Promise.all([api.credentials({ provider_id: found.id, ...(area ? { area } : {}), ...(level ? { level } : {}), ...(status ? { status } : {}), ...(query ? { search: query } : {}), limit: 100, offset: 0 }), api.credentialPathways(String(found.id)).catch(() => [])])
    }).then(([result, pathwayRows]) => { if (active) { const groups = recordList(result); setItems(groups.flatMap((group: any) => Array.isArray(group.items) ? group.items.map((item: any) => ({ ...item, area: item.area ?? group.area, level: item.level ?? group.level })) : [group])); setPathways(recordList(pathwayRows)); setError('') } }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : 'Could not load credentials.') }).finally(() => { if (active) setBusy(false) })
    return () => { active = false }
  }, [provider, query, level, area, status])
  const areas = [...new Set(items.map(item => item.area).filter(Boolean))]
  return <section className="microsoft-directory"><div className="directory-intro"><h2>{provider} credentials</h2><span className="directory-count"><b>{items.length}</b> results</span></div><div className="directory-tools"><label className="search-field"><Search size={17}/><input aria-label="Search credentials" placeholder="Search by exam code or name" value={query} onChange={event => setQuery(event.target.value)}/></label><label className="select-field"><span className="sr-only">Filter by level</span><select value={level} onChange={event => setLevel(event.target.value)}><option value="">All levels</option>{[...new Set(items.map(item => item.level).filter(Boolean))].map(item => <option key={item}>{item}</option>)}</select></label><label className="select-field"><span className="sr-only">Filter by status</span><select value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>{[...new Set(items.map(item => item.status).filter(Boolean))].map(item => <option key={item}>{item}</option>)}</select></label></div>{areas.length > 0 && <div className="directory-areas"><button className={!area ? 'selected' : ''} onClick={() => setArea('')}>All areas</button>{areas.map(item => <button key={item} className={area === item ? 'selected' : ''} onClick={() => setArea(item)}>{item}</button>)}</div>}{pathways.length > 0 && <section className="aws-roadmaps"><div className="directory-intro"><h2>Credential pathways</h2></div><div className="aws-roadmap-grid">{pathways.map((pathway, index) => <article className="aws-roadmap-card" key={pathway.id ?? index}><h3>{pathway.name ?? pathway.title ?? pathway.role}</h3><ol>{(pathway.steps ?? pathway.credentials ?? []).map((step: any, stepIndex: number) => <li key={step.credential_id ?? step.exam_code ?? stepIndex}><span>{stepIndex + 1}</span>{step.credential_name ?? step.name ?? credentialCode(step)}</li>)}</ol></article>)}</div></section>}{error ? <div className="empty-state" role="alert"><p>{error}</p></div> : busy ? <div className="loading"><span>Loading credentials…</span></div> : items.length ? <div className="credential-grid">{items.map((item, index) => { const statusDate = item.status_date ?? item.status_effective_date ?? item.retirement_date ?? item.effective_date; const credentialName = String(item.credential_name ?? item.name ?? ''); const credentialIdentity = [credentialCode(item), credentialName].map(normalizeCredential).filter(Boolean); const providerIdentity = normalizeCredential(provider); const matchingCourse = courses.find(course => { const courseProviderIdentity = normalizeCredential(course.provider); const providersMatch = courseProviderIdentity === providerIdentity || courseProviderIdentity.includes(providerIdentity) || providerIdentity.includes(courseProviderIdentity); return providersMatch && [course.name, ...(course.credentials ?? []).flatMap(credential => [credential.code, credential.name])].some(value => credentialIdentity.includes(normalizeCredential(value ?? ''))); }); return <article className="credential-card" key={item.credential_id ?? item.id ?? index}><div className="credential-card-top"><span className="directory-credential-icon"><Award size={18}/></span><span className="exam-code">{credentialCode(item) || 'Credential code unavailable'}</span></div><h5>{credentialName}</h5><span className={`credential-status ${String(item.status).toLowerCase()}`}><span/>{item.status ?? 'Status unavailable'}{statusDate ? ` · ${statusDate}` : ''}</span>{matchingCourse ? <button type="button" className="credential-course-action" onClick={() => onCoursePath(matchingCourse.id)}><BookOpen size={14}/>{courseActionLabel}<ArrowRight size={13}/></button> : item.url && <a href={item.url} target="_blank" rel="noreferrer">Official details <ArrowRight size={13}/></a>}</article> })}</div> : <div className="empty-state"><Search size={24}/><h3>No credentials found</h3></div>}</section>
}

function Settings({ email, usesGoogle, onDeleteAccount }: {
  email: string
  usesGoogle: boolean
  onDeleteAccount: (confirmation: string) => Promise<void>
}) {
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordBusy, setPasswordBusy] = useState(false)
  const [passwordMessage, setPasswordMessage] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [sessionsBusy, setSessionsBusy] = useState(false)
  const [sessionsMessage, setSessionsMessage] = useState('')
  const [sessionsError, setSessionsError] = useState('')
  const changePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (newPassword.length < 8 || newPassword !== confirmPassword || passwordBusy) return
    setPasswordBusy(true); setPasswordError(''); setPasswordMessage('')
    try {
      const result = await api.changePassword(currentPassword, newPassword)
      setCurrentPassword(''); setNewPassword(''); setConfirmPassword('')
      setPasswordMessage(`Password updated. Signed out ${result.revoked_sessions} other session${result.revoked_sessions === 1 ? '' : 's'}.`)
    } catch (reason) {
      setPasswordError(reason instanceof Error ? reason.message : 'Could not update your password.')
    } finally { setPasswordBusy(false) }
  }
  const revokeOtherSessions = async () => {
    if (sessionsBusy) return
    setSessionsBusy(true); setSessionsError(''); setSessionsMessage('')
    try {
      const result = await api.revokeOtherSessions()
      setSessionsMessage(result.revoked_sessions ? `Signed out ${result.revoked_sessions} other session${result.revoked_sessions === 1 ? '' : 's'}. This device remains signed in.` : 'There are no other active sessions.')
    } catch (reason) {
      setSessionsError(reason instanceof Error ? reason.message : 'Could not sign out other sessions.')
    } finally { setSessionsBusy(false) }
  }

  return <><PageIntro compact eyebrow="ACCOUNT" title="Settings" description="Manage your account security."/><section className="settings-section settings-security-section"><div className="settings-section-heading"><span className="settings-title-icon"><ShieldCheck size={18}/></span><div><h2>Password and security</h2><p>{usesGoogle ? 'Manage your Google sign-in and CloGo sessions.' : 'Update your password or sign out sessions on other devices.'}</p></div></div>{usesGoogle ? <div className="settings-sessions-row">
    <div><h3>Google password</h3><p>Change the password you use to sign in with Google in your Google Account settings.</p></div>
    <a className="button subtle-button" href="https://myaccount.google.com/signinoptions/password" target="_blank" rel="noopener noreferrer">Change Google password</a>
  </div> : <form className="settings-password-form" onSubmit={event => void changePassword(event)}><h3>Change password</h3><p>Enter your current password and choose a new password with at least 8 characters. If you sign in with Google or Microsoft, change that password through your provider.</p><label htmlFor="settings-current-password">Current password</label><input id="settings-current-password" type="password" autoComplete="current-password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} required disabled={passwordBusy}/><label htmlFor="settings-new-password">New password</label><input id="settings-new-password" type="password" autoComplete="new-password" minLength={8} value={newPassword} onChange={event => setNewPassword(event.target.value)} required disabled={passwordBusy}/><label htmlFor="settings-confirm-password">Confirm new password</label><input id="settings-confirm-password" type="password" autoComplete="new-password" minLength={8} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} required disabled={passwordBusy}/>{newPassword && confirmPassword && newPassword !== confirmPassword && <p className="settings-security-error" role="alert">The new passwords do not match.</p>}{passwordError && <p className="settings-security-error" role="alert">{passwordError}</p>}{passwordMessage && <p className="settings-security-success" role="status">{passwordMessage}</p>}<button className="button primary" type="submit" disabled={passwordBusy || newPassword.length < 8 || newPassword !== confirmPassword}>{passwordBusy ? 'Updating…' : 'Update password'}</button></form>}<div className="settings-sessions-row"><div><h3>Other signed-in sessions</h3><p>Sign out every other device. This device will stay signed in.</p>{sessionsError && <p className="settings-security-error" role="alert">{sessionsError}</p>}{sessionsMessage && <p className="settings-security-success" role="status">{sessionsMessage}</p>}</div><button className="button subtle-button" type="button" onClick={() => void revokeOtherSessions()} disabled={sessionsBusy}>{sessionsBusy ? 'Signing out…' : 'Sign out other sessions'}</button></div><p className="settings-security-note">Two-factor authentication is not available yet.</p></section><AccountDeletion email={email} usesGoogle={usesGoogle} onDeleteAccount={onDeleteAccount}/></>
}

export function PathView({ path, progress, courseComplete, hasCertificate, onViewCertificate, onTopic, onOpen, onBack }: { path: Certification; progress: LearnerProgress; courseComplete: boolean; hasCertificate: boolean; onViewCertificate: () => void; onTopic: (id: string) => void; onOpen: (page: LearningPage) => void; onBack: () => void }) {
  const completion = (hasCertificate || courseComplete) && <div className="adv-completion-note">
    <CheckCircle2 size={21}/><div><b>{hasCertificate ? 'Course complete' : 'Required lessons complete'}</b>
      <p>{hasCertificate ? 'You can revisit the course whenever you like.' : 'Your certificate is prepared automatically after all required quizzes are passed.'}</p>
    </div>{hasCertificate && <button className="button subtle-button" onClick={onViewCertificate}>View your certificate <Award size={16}/></button>}
  </div>
  if (path.concepts?.length) return <CourseRoad key={path.id} course={path} progress={progress} hasCertificate={hasCertificate} onBack={onBack}
    onConcept={concept => onOpen({ course: path, concept, view: 'concept' })} completion={completion} />
  return <div className="cp-compact-path-page">
    <AdventurePath key={path.id} path={path} progress={progress} hasCertificate={hasCertificate} onStop={onTopic} intro={<>
      <button className="back-link" onClick={onBack}><ArrowLeft size={15}/>All learning tracks</button>
      <header className="adv-page-intro is-compact"><div className="adv-intro-copy"><h1>{path.name}</h1></div></header>
      {completion}
    </>}/>
  </div>
}

export function CourseCertificateViewer({ learnerId, certificate, onClose }: { learnerId: string; certificate: CourseCertificate; onClose: () => void }) {
  const valid = certificate.validityStatus === 'valid'
  const printCertificate = () => { const card = document.getElementById(`course-certificate-${certificate.id}`); card?.classList.add('printing'); window.print(); card?.classList.remove('printing') }

  return <div className="certificate-viewer-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}><section className="certificate-viewer-dialog" role="dialog" aria-modal="true" aria-labelledby="certificate-viewer-title"><div className="certificate-viewer-toolbar"><span><Award size={17}/> Certificate details</span><button className="icon-button" aria-label="Close certificate" onClick={onClose}><X size={18}/></button></div><h2 id="certificate-viewer-title" className="sr-only">Certificate of Achievement</h2><CertificateArtwork learnerId={learnerId} certificate={certificate}/><div className="certificate-viewer-actions"><span className={`certificate-status-note ${valid ? 'valid' : 'expired'}`}>{valid ? 'This certificate is currently valid.' : 'This certificate has expired.'}</span><div><button className="button subtle-button" onClick={onClose}>Close</button><button className="button primary" onClick={printCertificate}><Award size={15}/>Print certificate</button><CertificateDownload learnerId={learnerId} certificate={certificate}/></div></div><CertificateShare key={certificate.id} learnerId={learnerId} certificate={certificate}/></section></div>
}

function Profile({ aiUsage, identity, offlineLessonCount, onOffline, online, catalog, progress, certificates, externalCertifications, learnerId, overall, onCertificationsChanged, onPath, onExplore }: { aiUsage: AiUsageSummary | null; identity: ReactNode; offlineLessonCount: number; onOffline: () => void; online: boolean; catalog: Certification[]; progress: LearnerProgress; certificates: CourseCertificate[]; externalCertifications: any[]; learnerId: string; overall: number; onCertificationsChanged: () => Promise<void>; onPath: (id: string) => void; onExplore: () => void; }) {
  const [selectedCertificate, setSelectedCertificate] = useState<CourseCertificate | null>(null)
  return <><AdventureProfile aiUsage={aiUsage} identity={identity} catalog={catalog} progress={progress} certificates={certificates} overall={overall} offlineLessonCount={offlineLessonCount} onOffline={onOffline} onPath={onPath} onExplore={onExplore} onCertificate={setSelectedCertificate}
    walletContent={<CoinWalletPanel online={online}/>}
    planningContent={<LearnerFeatures learnerId={learnerId} catalog={catalog}/>}
    externalContent={<VendorCertifications learnerId={learnerId} items={externalCertifications} onChanged={onCertificationsChanged}/>}/>
    {selectedCertificate && <CourseCertificateViewer learnerId={learnerId} certificate={selectedCertificate} onClose={() => setSelectedCertificate(null)}/>}</>
}

function VendorCertifications({ learnerId, items, onChanged }: { learnerId: string; items: any[]; onChanged: () => Promise<void> }) {
  const blank = { provider: 'AWS', credential_name: '', exam_code: '', earned_at: '', expires_at: '' }
  const [form, setForm] = useState(blank)
  const [editing, setEditing] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError(''); setMessage('')
    const body = { ...form, expires_at: form.expires_at || null }
    try { if (editing) await api.updateCertification(learnerId, editing, body); else await api.addCertification(learnerId, body); await onChanged(); setEditing(''); setForm(blank); setMessage('Certification saved.') }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save certification.') }
    finally { setBusy(false) }
  }
  const edit = (item: any) => { setEditing(String(item.id ?? item.certification_id)); setForm({ provider: item.provider ?? 'AWS', credential_name: item.credential_name ?? item.name ?? '', exam_code: item.exam_code ?? '', earned_at: String(item.earned_at ?? item.issued_at ?? '').slice(0, 10), expires_at: String(item.expires_at ?? '').slice(0, 10) }) }
  const remove = async (item: any) => { setBusy(true); setError(''); try { await api.deleteCertification(learnerId, String(item.id ?? item.certification_id)); await onChanged(); setMessage('Certification removed.') } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not remove certification.') } finally { setBusy(false) } }
  return <section className="profile-card vendor-certifications"><div className="section-heading compact"><div><div className="eyebrow spaced">VENDOR CREDENTIALS</div><h2>External certifications</h2></div><Award className="heading-icon" size={19}/></div><p>Manage provider certifications separately from CloGo course completion certificates.</p>{items.length ? <div className="course-certificate-list">{items.map((item, index) => <article className="course-certificate-open vendor-cert-item" key={item.id ?? item.certification_id ?? index}><span className="certificate-open-icon"><Award size={19}/></span><span className="certificate-open-copy"><b>{item.credential_name ?? item.name}</b><small>{item.provider}{item.exam_code ? ` · ${item.exam_code}` : ''} · Earned {item.earned_at ?? item.issued_at ?? 'date unavailable'}</small><small>Verification: {item.verification_status ?? item.verification ?? 'unknown'} · Source: {item.source_status ?? item.source ?? 'unknown'}{item.expires_at ? ` · Expires ${item.expires_at}` : ''}</small></span><span><button className="text-link" type="button" onClick={() => edit(item)}>Edit</button><button className="text-link" type="button" disabled={busy} onClick={() => void remove(item)}>Remove</button></span></article>)}</div> : <p className="profile-empty-copy">No external certifications have been added.</p>}<form className="vendor-cert-form" onSubmit={save}><h3>{editing ? 'Update certification' : 'Add a certification'}</h3><label>Provider<select value={form.provider} onChange={event => setForm(value => ({ ...value, provider: event.target.value }))}><option>AWS</option><option>Microsoft Azure</option><option>Google Cloud</option></select></label><label>Credential name<input required value={form.credential_name} onChange={event => setForm(value => ({ ...value, credential_name: event.target.value }))}/></label><label>Exam code<input value={form.exam_code} onChange={event => setForm(value => ({ ...value, exam_code: event.target.value }))}/></label><label>Earned date<input type="date" required value={form.earned_at} onChange={event => setForm(value => ({ ...value, earned_at: event.target.value }))}/></label><label>Expiry date (optional)<input type="date" value={form.expires_at} onChange={event => setForm(value => ({ ...value, expires_at: event.target.value }))}/></label><div><button className="button primary" type="submit" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Add certification'}</button>{editing && <button className="button subtle-button" type="button" onClick={() => { setEditing(''); setForm(blank) }}>Cancel</button>}</div>{error && <p role="alert">{error}</p>}{message && <p role="status">{message}</p>}</form></section>
}

export default App
