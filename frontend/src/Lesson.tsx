import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, BookOpen, Check, Cloud, GripVertical, ListChecks, MessageCircle, Send } from 'lucide-react'
import { api } from './api'
import LessonToolbar from './adventure/LessonToolbar'
import LessonDocument from './LessonDocument'
import MarkdownMessage from './MarkdownMessage'
import type { Certification, Topic } from './types'

type GuestLessonAccess = {
  remaining: number
  topicCount?: number
  ask: (question: string) => Promise<string>
  onContinue: () => void
  onOpenChat: () => void
}

export default function Lesson({ path, topic, guest, online, status, offlineSaved, offlineSaving, offlineUpdatedAt, offlineError, onSaveOffline, aiEnabled, aiBlockMessage, readingUpgrade, readingTokensRemaining, setSimpleOpen, chatOpen, chatWidth, setChatWidth, onAiUsageChanged, onExplainSimply, onRealWorldExample, initialPrompt, onChatClose, onBack, onQuiz, reading, conceptReading, onNext }: { path: Certification; topic: Topic; guest?: GuestLessonAccess; online: boolean; status: string; offlineSaved: boolean; offlineSaving: boolean; offlineUpdatedAt: string | null; offlineError: string; onSaveOffline: () => void; aiEnabled: boolean; aiBlockMessage: string; readingUpgrade: boolean; readingTokensRemaining?: number; setSimpleOpen?: (b: boolean) => void; chatOpen: boolean; chatWidth: number; setChatWidth: (width: number) => void; onAiUsageChanged?: () => void; onExplainSimply: () => void; onRealWorldExample: () => void; initialPrompt: { id: number; topicId: string; prompt: string } | null; onChatClose: () => void; onBack: () => void; onQuiz: () => void; reading: { read: boolean; busy: boolean; onRead: () => void }; conceptReading?: { title: string; topicIds: string[]; onPrevious?: () => void; next?: { label: string; opensQuiz: boolean; onClick: () => void } }; onNext?: () => void }) {
  const wasChatOpen = useRef(chatOpen)
  const documentationLinks = topic.docs.filter(doc => doc.url.trim())
  const readingTopics = conceptReading?.topicIds ?? path.topics.map(item => item.id)
  const topicNumber = Math.max(0, readingTopics.indexOf(topic.id)) + 1
  const lessonCredential = path.credentials?.find(item => item.code)?.code || path.name
  useEffect(() => {
    if (wasChatOpen.current && !chatOpen) onAiUsageChanged?.()
    wasChatOpen.current = chatOpen
  }, [chatOpen, onAiUsageChanged])
  return <><div className="lesson-reader-topbar"><button className="back-link" onClick={onBack}><ArrowLeft size={15}/>{guest ? 'All courses' : conceptReading?.title ?? path.name}</button><LessonToolbar duration={topic.duration} status={guest ? 'Preview' : status} offlineSaved={offlineSaved} offlineSaving={offlineSaving} offlineUpdatedAt={offlineUpdatedAt} offlineError={offlineError} onSaveOffline={onSaveOffline}/></div><div className="lesson-document-meta" aria-label="Lesson details"><span className="lesson-meta-tag lesson-meta-brand">Cloud Notes</span><span className="lesson-meta-tag">{lessonCredential}</span><span className="lesson-meta-tag">{path.name} · Topic {topicNumber} of {guest?.topicCount ?? readingTopics.length}</span><span className="lesson-meta-tag">{conceptReading?.title ?? path.level}</span></div><div className={`lesson-layout ${chatOpen ? 'lesson-chat-active' : ''} ${topic.contentHtml ? 'has-rich-content' : ''}`}><article className="lesson-body">{!topic.contentHtml && <header className="lesson-fallback-heading"><h1>{topic.title}</h1></header>}<div className="lesson-content">{topic.contentHtml && <LessonDocument html={topic.contentHtml} title={`${topic.title} lesson content`} />}<div className="lesson-section"><div className="section-kicker"><span className="section-number">01</span> THE IDEA</div><h2>What you’ll learn</h2><p>{topic.summary}</p><div className="callout"><span className="callout-icon"><Cloud size={18}/></span><p>{topic.example}</p></div></div><div className="lesson-section"><div className="section-kicker"><span className="section-number">02</span> KEY LANGUAGE</div><h2>Terms to know</h2>{topic.keyTerms.length ? <div className="term-list">{topic.keyTerms.map((term, i) => <div className="term-row" key={term}><span className="term-bullet">{String(i + 1).padStart(2, '0')}</span><span><b>{term}</b></span></div>)}</div> : <p>No key terms are published for this topic.</p>}</div><section className="simple-panel ai-topic-helper"><div className="ai-topic-helper-heading"><span className="simple-icon"><MessageCircle size={16}/></span><div><b>Study help</b><small>{aiEnabled ? `Ask about ${topic.title} in clear, beginner-friendly language.` : aiBlockMessage}</small></div></div>{readingUpgrade && <a className="button subtle-button" href="/subscribe">Get more reading AI with Premium</a>}<div className="ai-topic-helper-actions"><button type="button" className="text-link" disabled={!aiEnabled} title={!aiEnabled ? aiBlockMessage : undefined} onClick={() => { setSimpleOpen?.(false); onExplainSimply() }}>Explain in simple English <ArrowRight size={15}/></button><button type="button" className="text-link" disabled={!aiEnabled} title={!aiEnabled ? aiBlockMessage : undefined} onClick={onRealWorldExample}>Show a real-world example <ArrowRight size={15}/></button></div></section>{documentationLinks.length > 0 && (
      <div className="lesson-section docs-section">
        <h2>Official documentation</h2>
        <div className="doc-list">
          {documentationLinks.map((doc, i) => (
            <a className="doc-link" key={`${doc.title}-${i}`} href={doc.url} target="_blank" rel="noreferrer">
              <span className="doc-icon"><BookOpen size={16}/></span>
              <span><b>{doc.title}</b><small>{doc.provider} <i>·</i> {doc.topic}</small></span>
              <ArrowRight size={16}/>
            </a>
          ))}
        </div>
      </div>
    )}<div className="lesson-footer">
    {guest ? <button className="button primary" type="button" onClick={guest.onContinue}>Next concept <ArrowRight size={15}/></button> : <>
    {!reading.read && <button className="button subtle-button" type="button" disabled={reading.busy || !online} onClick={reading.onRead}>
      <Check size={16}/>{reading.busy ? 'Saving…' : 'Mark as read'}
    </button>}
    {conceptReading ? <>
    {reading.read && conceptReading.onPrevious && <button className="button subtle-button" type="button" onClick={conceptReading.onPrevious}>
      <ArrowLeft size={16}/> Previous topic
    </button>}
    {conceptReading.next && <button className="button primary" type="button"
      disabled={reading.busy || (!online && (!reading.read || conceptReading.next.opensQuiz))} onClick={conceptReading.next.onClick}>
      {conceptReading.next.label} <ArrowRight size={15}/>
    </button>}
    {!online && !reading.read && <small>Go online to save your reading progress.</small>}
    {!online && reading.read && conceptReading.next?.opensQuiz && <small>Go online to take the quiz.</small>}
  </> : <><button className="button primary" disabled={!online} title={!online ? "A network connection is required to load and submit the topic quiz." : undefined} onClick={onQuiz}><ListChecks size={16}/>{online ? "Take topic quiz" : "Quiz needs internet"} <ArrowRight size={16}/></button>{onNext && <button className="text-link" disabled={status !== 'Mastered'} title={status !== 'Mastered' ? 'Pass this topic quiz to unlock the next topic.' : undefined} onClick={onNext}>{status === 'Mastered' ? 'Continue to next topic' : 'Pass quiz to unlock next topic'} <ArrowRight size={15}/></button>}</>}</>}</div></div></article><LessonChat key={`${path.id}:${topic.id}`} path={path} topic={topic} guest={guest} open={chatOpen} aiEnabled={aiEnabled} aiBlockMessage={aiBlockMessage} readingUpgrade={readingUpgrade} readingTokensRemaining={readingTokensRemaining} onUsageChanged={onAiUsageChanged} width={chatWidth} setWidth={setChatWidth} initialPrompt={initialPrompt} onClose={onChatClose}/></div><div className={`lesson-bot-launcher${chatOpen ? ' is-open' : ''}`}><span className="lesson-bot-prompt"><i/> {chatOpen ? 'Minimize study bot' : 'Need a simple explanation? Ask Bot'}</span><button type="button" className="lesson-bot-button" aria-label={chatOpen ? 'Minimize study bot' : 'Open study bot'} title={aiEnabled ? 'Ask CloGo' : aiBlockMessage} onClick={() => { if (chatOpen) onChatClose(); else if (guest) guest.onOpenChat(); else if (aiEnabled) { setSimpleOpen?.(false); onExplainSimply() } }}><span className="lesson-bot-ripple"/><svg viewBox="0 0 64 64" aria-hidden="true"><line x1="32" y1="9" x2="32" y2="18" stroke="#e0e7ff" strokeWidth="3" strokeLinecap="round"/><circle className="lesson-bot-antenna" cx="32" cy="8" r="4.5" fill="#38bdf8"/><rect x="9" y="26" width="5" height="12" rx="2.5" fill="#bae6fd"/><rect x="50" y="26" width="5" height="12" rx="2.5" fill="#bae6fd"/><rect x="13" y="18" width="38" height="30" rx="12" fill="#fff"/><rect x="18" y="23" width="28" height="20" rx="8" fill="#172b4d"/><circle className="lesson-bot-eye" cx="26" cy="31.5" r="3.2" fill="#38bdf8"/><circle className="lesson-bot-eye" cx="38" cy="31.5" r="3.2" fill="#38bdf8"/><path d="M 27 37.5 Q 32 41.5 37 37.5" stroke="#a5b4fc" strokeWidth="2.2" strokeLinecap="round" fill="none"/></svg></button></div></>
}

function TutorBotAvatar() {
  return <svg className="tutor-bot-avatar" viewBox="0 0 48 48" aria-hidden="true"><line x1="24" y1="6" x2="24" y2="13" stroke="#dbeafe" strokeWidth="2.5" strokeLinecap="round"/><circle className="lesson-bot-antenna" cx="24" cy="5" r="3" fill="#38bdf8"/><rect x="10" y="13" width="28" height="22" rx="8" fill="#fff"/><rect x="14" y="17" width="20" height="14" rx="5" fill="#172b4d"/><circle className="lesson-bot-eye" cx="19.5" cy="23.5" r="2.3" fill="#38bdf8"/><circle className="lesson-bot-eye" cx="28.5" cy="23.5" r="2.3" fill="#38bdf8"/><path d="M20.5 27.5 Q24 30 27.5 27.5" stroke="#a5b4fc" strokeWidth="1.8" strokeLinecap="round" fill="none"/></svg>
}

function LessonChat({ path, topic, guest, open, aiEnabled, aiBlockMessage, readingUpgrade, readingTokensRemaining, onUsageChanged, width, setWidth, initialPrompt, onClose }: { path: Certification; topic: Topic; guest?: GuestLessonAccess; open: boolean; aiEnabled: boolean; aiBlockMessage: string; readingUpgrade: boolean; readingTokensRemaining?: number; onUsageChanged?: () => void; width: number; setWidth: (width: number) => void; initialPrompt: { id: number; topicId: string; prompt: string } | null; onClose: () => void }) {
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; content: string }[]>([{ role: 'assistant', content: `I can help you understand ${topic.title}. Ask me a question about this lesson.` }])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [conversationId, setConversationId] = useState<string | null>(null)
  const messagesRef = useRef<HTMLDivElement | null>(null)
  const followLatestRef = useRef(true)
  const [showScrollToLatest, setShowScrollToLatest] = useState(false)
  const resizeState = useRef<{ startX: number; startWidth: number } | null>(null)
  const stopResizeRef = useRef<(() => void) | null>(null)
  const submittedPromptRef = useRef<number | null>(null)
  const wasOpenRef = useRef(open)
  useEffect(() => () => stopResizeRef.current?.(), [])
  useEffect(() => { if (open && aiEnabled && initialPrompt && submittedPromptRef.current !== initialPrompt.id) { submittedPromptRef.current = initialPrompt.id; void sendMessage(initialPrompt.prompt, false) } }, [open, aiEnabled, initialPrompt?.id])
  useEffect(() => {
    if (open && !wasOpenRef.current) followLatestRef.current = true
    wasOpenRef.current = open
  }, [open])
  useEffect(() => {
    if (!open) return
    if (followLatestRef.current) {
      const messagesElement = messagesRef.current
      if (messagesElement) messagesElement.scrollTop = messagesElement.scrollHeight
      setShowScrollToLatest(false)
    }
  }, [messages, sending, open])
  const onMessagesScroll = () => {
    const element = messagesRef.current
    if (!element) return
    const atLatest = element.scrollHeight - element.scrollTop - element.clientHeight < 48
    followLatestRef.current = atLatest
    setShowScrollToLatest(!atLatest)
  }
  const scrollToLatest = () => {
    const element = messagesRef.current
    if (!element) return
    followLatestRef.current = true
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
    setShowScrollToLatest(false)
  }
  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    stopResizeRef.current?.()
    const target = event.currentTarget
    const pointerId = event.pointerId
    target.setPointerCapture(pointerId)
    const start = { startX: event.clientX, startWidth: width }
    resizeState.current = start
    const move = (moveEvent: PointerEvent) => { if (moveEvent.pointerId !== pointerId || !resizeState.current) return; setWidth(Math.min(Math.max(start.startWidth + start.startX - moveEvent.clientX, 300), Math.min(760, window.innerWidth - 340))) }
    const stop = (endEvent?: PointerEvent) => {
      if (endEvent && endEvent.pointerId !== pointerId) return
      resizeState.current = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', onPointerEnd)
      window.removeEventListener('pointercancel', onPointerEnd)
      window.removeEventListener('blur', onWindowBlur)
      target.removeEventListener('lostpointercapture', onPointerEnd)
      if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId)
      stopResizeRef.current = null
    }
    const onPointerEnd = (endEvent: PointerEvent) => stop(endEvent)
    const onWindowBlur = () => stop()
    stopResizeRef.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', onPointerEnd)
    window.addEventListener('pointercancel', onPointerEnd)
    window.addEventListener('blur', onWindowBlur)
    target.addEventListener('lostpointercapture', onPointerEnd)
  }
  const sendMessage = async (rawMessage: string, showUserMessage = true) => {
    const message = rawMessage.trim()
    if (!message || sending) return
    if (!aiEnabled) { setError(aiBlockMessage); return }
    const nextMessages = showUserMessage ? [...messages, { role: 'user' as const, content: message }] : messages
    let streamedText = ''
    setMessages([...nextMessages, { role: 'assistant', content: '' }]); setDraft(''); setSending(true); setError('')
    const appendDelta = (event: { event: string; data: Record<string, unknown> | string }) => {
      if (event.event !== 'delta') return
      const delta = typeof event.data === 'string' ? event.data : String(event.data.text ?? '')
      if (!delta) return
      streamedText += delta
      setMessages(current => current.map((item, index) => index === current.length - 1 && item.role === 'assistant' ? { ...item, content: streamedText } : item))
    }
    try {
      let finalAnswer = ''
      let nextConversationId = conversationId ?? undefined
      if (guest) {
        finalAnswer = await guest.ask(message)
      } else {
        await api.tutorStream({ path_id: path.id, topic_id: topic.id, message, history: messages.slice(1).slice(-12).map(item => ({ role: item.role, content: item.content })), ...(conversationId ? { conversation_id: conversationId } : {}) }, event => {
          if (typeof event.data === 'string') return
          if ((event.event === 'meta' || event.event === 'done') && typeof event.data.conversation_id === 'string') nextConversationId = event.data.conversation_id
          if (event.event === 'done' && typeof event.data.answer === 'string') finalAnswer = event.data.answer
          appendDelta(event)
        })
      }
      if (nextConversationId) setConversationId(nextConversationId)
      if (finalAnswer) setMessages(current => current.map((item, index) => index === current.length - 1 && item.role === 'assistant' ? { ...item, content: finalAnswer } : item))
    } catch (reason) {
      if (guest) {
        setMessages(messages)
        setDraft(current => current || message)
      } else {
        setMessages(current => current.map((item, index) => index === current.length - 1 && item.role === 'assistant' && !item.content ? { ...item, content: 'I couldn’t get a response just now.' } : item))
      }
      setError(reason instanceof Error ? reason.message : 'CloGo could not answer right now.')
    }
    finally { setSending(false); onUsageChanged?.() }
  }
  const send = async (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); await sendMessage(draft) }
  return <aside className={`lesson-chat-panel ${open ? 'open' : 'closed'}`} style={{ width: open ? width : 0 }} aria-hidden={!open}>
    {open && <>
      <div className="lesson-chat-resize" role="separator" aria-label="Resize chat panel" aria-orientation="vertical" aria-valuemin={300} aria-valuemax={Math.min(760, window.innerWidth - 340)} aria-valuenow={width} tabIndex={0} onKeyDown={event => { if (event.key === 'ArrowLeft') { event.preventDefault(); setWidth(Math.min(width + 24, Math.min(760, window.innerWidth - 340))) } else if (event.key === 'ArrowRight') { event.preventDefault(); setWidth(Math.max(300, width - 24)) } }} onPointerDown={startResize}><GripVertical size={16}/></div>
      <header className="lesson-chat-header"><span className="lesson-chat-avatar"><TutorBotAvatar/></span><div className="lesson-chat-heading"><b>Ask CloGo <i className="lesson-chat-online-dot"/></b><small>{guest ? `${guest.remaining} guest ${guest.remaining === 1 ? 'question' : 'questions'} left` : readingTokensRemaining != null ? `${readingTokensRemaining.toLocaleString()} reading tokens left today` : 'Ask about this lesson'}</small></div><button className="icon-button" onClick={onClose} aria-label="Minimize study bot" title="Minimize study bot">—</button></header>
      <div className="lesson-chat-quick-prompts" aria-label="Quick prompts"><button type="button" disabled={!aiEnabled || sending} onClick={() => void sendMessage(`Explain “${topic.title}” in simple English, using short sentences and one familiar everyday analogy.`)}>✨ Simple English</button><button type="button" disabled={!aiEnabled || sending} onClick={() => void sendMessage(`Give me one clear real-world example of “${topic.title}” and explain how each part maps to the concept.`)}>🥐 Real Example</button><button type="button" disabled={!aiEnabled || sending} onClick={() => void sendMessage(`Explain how billing works for “${topic.title}” in simple English. Describe pay-as-you-go, what usage affects the cost, and give one clear everyday example.`)}>💳 How Billing Works</button></div>
      <div className="lesson-chat-messages" ref={messagesRef} onScroll={onMessagesScroll} aria-live="polite">{messages.map((item, index) => <div className={`lesson-chat-message ${item.role}`} key={`${item.role}-${index}`}><span>{item.role === 'assistant' ? 'CLOUD BOT' : 'YOU'}</span>{item.role === 'assistant' ? <MarkdownMessage content={item.content}/> : <p>{item.content}</p>}</div>)}{sending && <div className="lesson-chat-message assistant typing"><span>CLOUD BOT</span><p>Putting together an answer…</p></div>}</div>
      {showScrollToLatest && <button type="button" className="lesson-chat-scroll-bottom" onClick={scrollToLatest} aria-label="Scroll to latest message" title="Scroll to latest message"><ArrowDown size={19}/></button>}
      {error && (!guest || aiEnabled) && <p className="lesson-chat-error" role="alert">{error}</p>}
      {!aiEnabled && <p className="lesson-chat-error" role="status">{aiBlockMessage}{guest && <> <button className="text-link" type="button" onClick={guest.onContinue}>Log in to continue</button></>}{readingUpgrade && <> <a href="/subscribe">View Premium plans</a></>}</p>}
      <form className="lesson-chat-form" onSubmit={send}><textarea aria-label="Ask about this lesson" rows={2} maxLength={guest ? 500 : undefined} placeholder={aiEnabled ? 'Ask a question about this lesson…' : 'Study help is unavailable'} value={draft} disabled={!aiEnabled} onChange={event => setDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }}/><button className="button primary" type="submit" disabled={!aiEnabled || sending || !draft.trim()} aria-label="Send message">{sending ? 'Sending…' : <>Send <Send size={15}/></>}</button></form>
      <small className="lesson-chat-context">Answers are grounded in {topic.title}.</small>
    </>}
  </aside>
}
