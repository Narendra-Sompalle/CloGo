import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { safeLessonPreviewDocument } from './safeHtml'

export default function LessonDocument({ html, title }: { html: string; title: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [token] = useState(() => globalThis.crypto?.randomUUID?.())
  const document = useMemo(() => safeLessonPreviewDocument(html, token), [html, token])

  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame || !token) return
    frame.style.height = '900px'
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow) return
      const message = event.data as { type?: string; token?: string; height?: number } | null
      if (message?.type !== 'cloudpath:lesson-height' || message.token !== token || !Number.isFinite(message.height)) return
      frame.style.height = `${Math.max(1, Math.ceil(message.height as number))}px`
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [html, token])

  return <iframe ref={frameRef} className="lesson-html-content" title={title}
    sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" srcDoc={document} />
}
