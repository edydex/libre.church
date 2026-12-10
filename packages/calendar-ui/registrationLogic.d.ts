export declare function questionShown(
  question: { showIf?: { question: string; answer: string | true } | null } | null | undefined,
  questions: Array<{ id: string; type: string; perPerson?: boolean; showIf?: { question: string; answer: string | true } | null }>,
  signupAnswers?: Record<string, unknown>, personAnswers?: Record<string, unknown>,
): boolean

export type FormSectionKind = 'about' | 'people' | 'stay' | 'payment' | 'custom'
export type FormSection = { id: string; kind: FormSectionKind; title: string }
type SectionQuestion = { id?: unknown; section?: unknown; perPerson?: unknown; showIf?: unknown }
export declare const SECTION_KINDS: FormSectionKind[]
/** The form's sections, in order; a form saved before sections gets the layout it always had. */
export declare function formSections(form: {
  sections?: unknown; questions?: unknown; maxPartySize?: number | null; priceCents?: number | null; price?: unknown
} | null | undefined): FormSection[]
/** The section a question sits in. */
export declare function questionSection(question: SectionQuestion | null | undefined, sections: FormSection[]): string
/** Questions in section order, each with its section. */
export declare function questionsBySection<T extends SectionQuestion>(questions: T[], sections: FormSection[]): Array<T & { section: string }>
