import { useEffect, useRef } from 'react'
import { BookOpen, Flag, ListChecks } from 'lucide-react'
import CloGoMark from './CloGoMark'
import './app-loading.css'

const route = 'M 30 139 C 72 139 76 91 117 91 C 151 91 165 115 198 115 C 234 115 244 48 290 48'
const stops = [
  { Icon: BookOpen, left: 117, top: 91, delay: '.6s' },
  { Icon: ListChecks, left: 198, top: 115, delay: '1.8s' },
  { Icon: Flag, left: 290, top: 48, delay: '3.45s' },
]

export default function AppLoadingScreen({ message, inline = false }: { message: string; inline?: boolean }) {
  const road = useRef<HTMLCanvasElement>(null)
  const Container = inline ? 'div' : 'main'

  useEffect(() => {
    const canvas = road.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return

    ctx.resetTransform()
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.scale(2, 2)
    const path = new Path2D(route)
    const gradient = ctx.createLinearGradient(30, 139, 290, 48)
    gradient.addColorStop(0, '#b4e6fa')
    gradient.addColorStop(.48, '#8abff2')
    gradient.addColorStop(1, '#a7a6f0')
    ctx.lineCap = 'round'
    ctx.setLineDash([])
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 18
    ctx.stroke(path)
    ctx.strokeStyle = gradient
    ctx.lineWidth = 13
    ctx.stroke(path)
    ctx.setLineDash([3, 5])
    ctx.strokeStyle = '#ffffffdc'
    ctx.lineWidth = 1.5
    ctx.stroke(path)
  }, [])

  return (
    <Container className={`app-loading-screen${inline ? ' is-inline' : ''}`}>
      <div className="app-loading-scene" aria-hidden="true">
        <div className="app-loading-map">
          <canvas ref={road} className="app-loading-road" width={640} height={360} />
          {stops.map(({ Icon, left, top, delay }) => (
            <span className="app-loading-stop" key={left} style={{ left, top, animationDelay: delay }}>
              <Icon size={17} strokeWidth={1.8} />
            </span>
          ))}
          <span className="app-loading-traveler" style={{ offsetPath: `path('${route}')` }}>
            <CloGoMark size={32} />
          </span>
        </div>
      </div>
      <p className="app-loading-status" role="status">{message}</p>
    </Container>
  )
}
