import { AIHelp } from './AIHelp'

type Props = {
  assessmentKind: 'quiz' | 'practice'
  attemptId: string
  questionId: string
}

export function QuestionAIHelp({ assessmentKind, attemptId, questionId }: Props) {
  return <AIHelp title="AI explanation" context={{ kind: 'assessment', assessmentKind, attemptId, questionId }}/>
}
