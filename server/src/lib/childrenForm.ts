// The ready-made questions for a children's event (a camp, a club), as the form builder adds them:
// what teams, check-in and pickup need, and what leaders have to know to keep a child safe.
import type { QuestionType } from './eventRegistration'

export type ReadyQuestion = { label: string; type: QuestionType; required?: boolean; options?: string[]; help?: string }

export const CHILDREN_SECTION = 'Children'
export const CHILD_QUESTIONS: ReadyQuestion[] = [
  { label: 'Child’s full name', type: 'text', required: true },
  { label: 'Age on the first day', type: 'number', required: true },
  { label: 'Gender', type: 'choice', options: ['Boy', 'Girl'], required: true },
  { label: 'Allergies', type: 'text', required: true, help: 'Food, medicine, insects. Write “None” if there are none.' },
  { label: 'Medications', type: 'paragraph', help: 'Name, dose and when to take it. Leave blank if there are none.' },
  { label: 'Friend to be on the same team with', type: 'text' },
]
export const SAFETY_SECTION = 'Safety and permission'
export const SAFETY_QUESTIONS: ReadyQuestion[] = [
  { label: 'Emergency contact (name and phone)', type: 'text', required: true, help: 'Someone we can call if we can’t reach you.' },
  { label: 'Who may pick up your children?', type: 'text', required: true, help: 'Full names, including your own. We hand children over only to these people.' },
  { label: 'I give permission for my children to take part, and to get emergency medical care if I can’t be reached', type: 'checkbox', required: true },
]
