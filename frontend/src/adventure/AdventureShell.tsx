import { useCartoon } from './CartoonState'
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import {
  AnimatePresence,
  motion,
  MotionConfig,
  useReducedMotion,
} from 'framer-motion'
import {
  CreditCard,
  Crown,
  Flame,
  LogOut,
  Settings,
  UserRound,
  WifiOff,
  Zap,
} from 'lucide-react'
import type { Certification } from '../types'
import type { AdventureScreen } from './types'
import CloGoMark from '../CloGoMark'
import { AdventureDialog, SpringButton } from './ui'
import { useAdventure } from './AdventureState'
import { destinations } from './navigation'
import type { WeeklyStreak } from '../api'
import StreakDetails from './StreakDetails'
import { CoinWalletPanel } from '../Coins'

function Counter({ value, label }: { value: string | number; label: string }) {
  return (
    <span className="adv-counter" aria-label={label}>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.b
          key={value}
          initial={{ y: 9, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -9, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 400, damping: 28 }}
        >
          {value}
        </motion.b>
      </AnimatePresence>
    </span>
  )
}

export default function AdventureShell({
  children,
  scrollRegion,
  screen,
  name,
  catalog,
  pathId,
  onNavigate,
  onOpenSubscription,
  onLogout,
  notifications,
  online,
  examFocused = false,
  premiumAccess,
  reading = screen === 'lesson' || screen === 'quiz',
  weeklyStreak = null,
  streakError = '',
  onRefreshStreak,
}: {
  children: ReactNode
  scrollRegion: RefObject<HTMLElement>
  screen: AdventureScreen
  name: string
  catalog: Certification[]
  pathId: string
  onNavigate: (screen: AdventureScreen) => void
  onOpenSubscription?: () => void
  onLogout: () => void
  notifications: ReactNode
  online: boolean
  examFocused?: boolean
  premiumAccess?: boolean
  reading?: boolean
  weeklyStreak?: WeeklyStreak | null
  streakError?: string
  onRefreshStreak?: () => Promise<void>
}) {
  const cartoon = useCartoon()
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const [streakOpen, setStreakOpen] = useState(false)
  const [walletOpen, setWalletOpen] = useState(false)
  const [streakRefreshing, setStreakRefreshing] = useState(false)
  const [streakRefreshFailed, setStreakRefreshFailed] = useState(false)
  const streakPending = useRef(false)
  const refreshStreak = async () => {
    if (!online || !onRefreshStreak || streakPending.current) return
    streakPending.current = true
    setStreakRefreshFailed(false)
    setStreakRefreshing(true)
    try {
      await onRefreshStreak()
    } catch {
      setStreakRefreshFailed(true)
    } finally {
      streakPending.current = false
      setStreakRefreshing(false)
    }
  }
  const accountMenuRef = useRef<HTMLDivElement>(null)
  const avatarRef = useRef<HTMLButtonElement>(null)
  const primaryNavRef = useRef<HTMLElement>(null)
  const { xp, earnedXp, wallet, walletError, streak } = useAdventure()
  const reduced = useReducedMotion()
  useEffect(() => {
    if (!accountMenuOpen) return
    const pointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (!accountMenuRef.current?.contains(target) && !target?.closest('.adv-avatar')) {
        setAccountMenuOpen(false)
      }
    }
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false)
        avatarRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', pointerDown)
    document.addEventListener('keydown', keydown)
    return () => {
      document.removeEventListener('pointerdown', pointerDown)
      document.removeEventListener('keydown', keydown)
    }
  }, [accountMenuOpen])
  const navigate = (target: AdventureScreen) => {
    setAccountMenuOpen(false)
    onNavigate(target)
  }
  const openSubscription = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!onOpenSubscription || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onOpenSubscription()
  }
  const level = Math.floor(earnedXp / 500) + 1
  const activeScreen = ['path', 'lesson', 'quiz', 'catalog'].includes(screen)
    ? 'dashboard'
    : screen === 'active-users' ? 'challenges' : screen
  useEffect(() => {
    const navigation = primaryNavRef.current
    const active = navigation?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!navigation || !active) return

    const revealActive = () => {
      const visible = navigation.getBoundingClientRect()
      const tab = active.getBoundingClientRect()
      if (tab.left < visible.left) navigation.scrollLeft += tab.left - visible.left
      else if (tab.right > visible.right) navigation.scrollLeft += tab.right - visible.right
    }
    revealActive()
    const observer = new ResizeObserver(revealActive)
    observer.observe(navigation)
    return () => observer.disconnect()
  }, [activeScreen, examFocused])
  return (
    <MotionConfig reducedMotion="user">
      <div
        className={`adventure-app bg-slate-50 text-slate-800${screen === 'dashboard' ? ' cp-course-home' : ''}${reading ? ' adv-reading' : ''}${screen === 'lesson' ? ' adv-lesson-reading' : ''}${examFocused ? ' adv-exam-focused' : ''}`}
      >
        <a className="adv-skip" href="#adventure-main">
          Skip to content
        </a>
        <div className="adv-ambient" aria-hidden="true">
          <motion.i
            animate={reduced ? undefined : { x: [0, 45, 0], y: [0, 70, 0] }}
            transition={{ duration: 24, repeat: Infinity }}
          />
          <motion.i
            animate={reduced ? undefined : { x: [0, -55, 0], y: [0, -45, 0] }}
            transition={{ duration: 29, repeat: Infinity }}
          />
        </div>
        {!examFocused && <header className="adv-header border-b border-slate-200/80 bg-white/80 backdrop-blur-xl">
          <SpringButton
            className="adv-logo"
            onClick={() => navigate('dashboard')}
            aria-label="CloGo home"
          >
            <span className="clogo-mark-tile">
              <CloGoMark />
            </span>
            CloGo
          </SpringButton>
          <nav ref={primaryNavRef} className="adv-primary-nav" aria-label="Primary navigation">
            {destinations.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                onClick={() => navigate(id)}
                className={`adv-button adv-primary-nav-link${activeScreen === id ? ' is-active' : ''}`}
                aria-current={activeScreen === id ? 'page' : undefined}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="adv-header-stats">
            {premiumAccess !== true && (
              <a className="adv-button adv-upgrade-link" href="/subscribe" title="Upgrade to Premium" onClick={openSubscription}>
                <Crown size={16} aria-hidden="true" />
                Go Pro
              </a>
            )}
            <SpringButton
              className="adv-stat adv-streak cp-streak-badge"
              title={`${streak} day study streak`}
              aria-label="View study streak"
              aria-haspopup="dialog"
              aria-expanded={streakOpen}
              onClick={() => {
                setStreakOpen(true)
                void refreshStreak()
              }}
            >
              <Flame size={20} />
              <Counter value={streak} label={`${streak} day streak`} />
            </SpringButton>
            <SpringButton
              className="adv-stat adv-gems"
              title={walletError || 'Open your XP wallet'}
              aria-label={`Open XP wallet${
                wallet
                  ? ` · ${xp.toLocaleString()} XP available`
                  : ''
              }`}
              aria-haspopup="dialog"
              aria-expanded={walletOpen}
              onClick={() => setWalletOpen(true)}
            >
              <Zap size={20} />
              <Counter
                value={wallet ? xp.toLocaleString() : '—'}
                label="Available XP"
              />
            </SpringButton>
            <div className="adv-notifications">{notifications}</div>
            <SpringButton
              ref={avatarRef}
              className="adv-avatar"
              onClick={() => setAccountMenuOpen(open => !open)}
              aria-label="Open account menu"
              aria-haspopup="true"
              aria-expanded={accountMenuOpen}
            >
              {cartoon.badge ? (
                <img src={cartoon.badge} alt="" className="cp-header-cartoon" />
              ) : (
                name
                  .split(/\s+/)
                  .map((part) => part[0])
                  .join('')
                  .slice(0, 2)
                  .toUpperCase()
              )}
              <span>{level}</span>
            </SpringButton>
            {accountMenuOpen && <div className="adv-account-menu" ref={accountMenuRef} aria-label="Account options">
              {premiumAccess !== undefined && <div className="adv-account-plan">
                <span className={`account-plan-badge${premiumAccess ? ' is-premium' : ''}`}>
                  {premiumAccess ? 'Premium plan' : 'Free plan'}
                </span>
              </div>}
              <SpringButton onClick={() => navigate('profile')}><UserRound size={16}/>Your profile</SpringButton>
              <a href="/subscribe" onClick={openSubscription}><CreditCard size={16}/>{premiumAccess ? 'Manage subscription' : premiumAccess === false ? 'Upgrade plan' : 'Subscription'}</a>
              <SpringButton onClick={() => navigate('settings')}><Settings size={16}/>Settings</SpringButton>
              <SpringButton onClick={() => { setAccountMenuOpen(false); onLogout() }}><LogOut size={16}/>Sign out</SpringButton>
            </div>}
          </div>
        </header>}
        <main ref={scrollRegion} id="adventure-main" tabIndex={0} className={`adv-main${screen === 'catalog' ? ' adv-main-catalog' : ''}`}>
          {!online && !examFocused && (
            <div className="adv-offline" role="status">
              <WifiOff size={16} />
              You’re offline. Saved lessons are still available.
              <SpringButton onClick={() => navigate('offline')}>
                Open saved lessons
              </SpringButton>
            </div>
          )}
          <motion.div
            className={`adv-page${screen === 'catalog' ? ' adv-page-catalog' : ''}${screen === 'mock-test' ? ' adv-page-practice' : ''}${screen === 'challenges' || screen === 'active-users' ? ' adv-page-challenges' : ''}${screen === 'discussions' ? ' adv-page-community' : ''}${screen === 'leaderboard' ? ' adv-page-leaderboard' : ''}${screen === 'certification-paths' ? ' adv-page-certifications' : ''}`}
            key={screen === 'active-users' ? 'challenges' : screen}
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.2 }}
          >
            {children}
          </motion.div>
        </main>
        {walletOpen && !examFocused && (
          <AdventureDialog
              title="Your XP wallet"
            className="cp-wallet-dialog"
            onClose={() => {
              if (
                !document.querySelector(
                  '.coin-modal',
                )
              )
                setWalletOpen(false)
            }}
          >
            <CoinWalletPanel online={online} />
          </AdventureDialog>
        )}
        {streakOpen && !examFocused && (
          <StreakDetails
            streak={streak}
            week={weeklyStreak}
            error={
              streakError ||
              (streakRefreshFailed ? 'Could not refresh study activity.' : '')
            }
            online={online}
            refreshing={streakRefreshing}
            canLearn={
              !!catalog.find((path) => path.id === pathId)?.topics.length
            }
            onLearn={() => {
              setStreakOpen(false)
              navigate('path')
            }}
            onClose={() => setStreakOpen(false)}
          />
        )}
      </div>
    </MotionConfig>
  )
}
