import type { ComponentType } from 'react'
export declare const QuestionInput: ComponentType<{ question: any; value: unknown; onChange: (value: any) => void; error?: string | null; name?: string }>
export declare function resizePeople<T extends Record<string, unknown>>(people: T[], count: number): T[]
