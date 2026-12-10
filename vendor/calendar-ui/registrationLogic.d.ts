export declare function questionShown(
  question: { showIf?: { question: string; answer: string | true } | null } | null | undefined,
  questions: Array<{ id: string; type: string; perPerson?: boolean; showIf?: { question: string; answer: string | true } | null }>,
  signupAnswers?: Record<string, unknown>, personAnswers?: Record<string, unknown>,
): boolean
