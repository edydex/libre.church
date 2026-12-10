/** The public sign-up wording in one language (strings, and functions that fill in amounts and names). */
export type PublicText = { [key: string]: any }
export declare function publicText(language: string): PublicText
export declare function usePublicLanguage(): [string, (language: string) => void, string[]]
export declare const PUBLIC_LANGUAGES: string[]
