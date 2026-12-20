import {
  Award,
  BookOpen,
  Map,
  MessageCircle,
  Swords,
  Trophy,
} from 'lucide-react'
import type { AdventureScreen } from './types'
import { PUBLIC_COURSES_PATH } from '../courseRoutes'

export const destinations = [
  { id: 'dashboard', label: 'Courses', icon: Map, publicSection: 'learn', publicPath: PUBLIC_COURSES_PATH },
  { id: 'challenges', label: 'Challenges', icon: Swords, detail: '1v1' },
  { id: 'leaderboard', label: 'Leaderboard', icon: Trophy, publicSection: 'leaderboard', publicPath: '/leaderboard' },
  { id: 'discussions', label: 'Community', icon: MessageCircle, publicSection: 'discuss', publicPath: '/discussions' },
  { id: 'mock-test', label: 'Practice Exams', icon: BookOpen, publicSection: 'practice', publicPath: '/practice-arena' },
  { id: 'certification-paths', label: 'Certifications', icon: Award, publicSection: 'certifications', publicPath: '/certifications' },
] as const satisfies readonly {
  id: AdventureScreen
  label: string
  icon: typeof Map
  detail?: string
  publicSection?: string
  publicPath?: string
}[]

export const publicDestinations = destinations.filter(destination => 'publicPath' in destination)

