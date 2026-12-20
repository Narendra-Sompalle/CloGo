import type { ReactNode } from 'react'
import { motion, useReducedMotion } from 'framer-motion'
import PageIntro from './adventure/PageIntro'
import './quiz-challenges.css'

type ChallengeScreen = 'challenges' | 'active-users'

export default function ChallengesSection({ screen, onNavigate, children }: {
  screen: ChallengeScreen
  onNavigate: (screen: ChallengeScreen) => void
  children: ReactNode
}) {
  const reducedMotion = useReducedMotion()
  return <section className="challenges-section" aria-label="Challenges">
    <PageIntro compact eyebrow="CHALLENGES" title="Challenges"/>
    <nav className="challenges-navigation" aria-label="Challenge navigation">
      <button type="button" aria-current={screen === 'challenges' ? 'page' : undefined} onClick={() => onNavigate('challenges')}>
        Quiz Challenges
      </button>
      <button type="button" aria-current={screen === 'active-users' ? 'page' : undefined} onClick={() => onNavigate('active-users')}>
        Active Users
      </button>
    </nav>
    <motion.div key={screen} className="challenges-content" initial={reducedMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reducedMotion ? 0 : .2 }}>
      {children}
    </motion.div>
  </section>
}
