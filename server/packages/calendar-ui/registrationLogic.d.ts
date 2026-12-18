export declare function questionShown(
  question: { showIf?: { question: string; answer: string | true } | null } | null | undefined,
  questions: Array<{ id: string; type: string; perPerson?: boolean; showIf?: { question: string; answer: string | true } | null }>,
  signupAnswers?: Record<string, unknown>, personAnswers?: Record<string, unknown>,
): boolean

export type FormSectionKind = 'about' | 'people' | 'stay' | 'payment' | 'custom'
/** A section shown only while a question asked once has one of these answers (any answer list for a checkbox: checked). */
export type SectionRule = { question: string; answers: string[] }
export type FormSection = { id: string; kind: FormSectionKind; title: string; showIf?: SectionRule | null }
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
type RuleForm = { sections?: unknown; questions?: unknown; maxPartySize?: number | null; priceCents?: number | null; price?: unknown }
/** Whether a section is shown, given the answers asked once per sign-up. */
export declare function sectionShown(section: FormSection | null | undefined, form: RuleForm | null | undefined, signupAnswers?: Record<string, unknown>): boolean
/** Whether a question is asked: its section is shown and (for a follow-up) its earlier question has the chosen answer. */
export declare function questionAsked(question: { id?: unknown; section?: unknown; perPerson?: unknown; showIf?: unknown } | null | undefined,
  form: RuleForm | null | undefined, signupAnswers?: Record<string, unknown>, personAnswers?: Record<string, unknown>): boolean
/** The form in the visitor's language: the organizer's translations where written; answers keep their values (`optionLabels` shows them). */
export declare function localizedForm<T extends { language?: string; sections?: unknown; questions?: unknown } | null | undefined>(form: T, language: string): T
