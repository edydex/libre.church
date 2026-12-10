'use client'

// The public sign-up wording now lives with the shared sign-up form (packages/calendar-ui), so the
// church website and the libre.church app say the same thing. Server pages keep importing it from here.
export { publicText, usePublicLanguage, PUBLIC_LANGUAGES } from '../../packages/calendar-ui/registrationText.js'
export type { PublicText } from '../../packages/calendar-ui/registrationText.js'
