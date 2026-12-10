import type { ComponentType, ReactNode } from 'react'
export declare const QuestionInput: ComponentType<{ question: any; value: unknown; onChange: (value: any) => void; error?: string | null; name?: string }>
export declare function resizePeople<T extends Record<string, unknown>>(people: T[], count: number): T[]
export declare function nextPeopleCount(text: string, max: number): number | null
export declare const PeopleCount: ComponentType<{ value: number; max: number; onChange: (count: number) => void; label: ReactNode; hint?: ReactNode; error?: ReactNode; className?: string }>
