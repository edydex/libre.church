import type { ComponentType } from 'react'
/** Calls the church server: resolves to the status and parsed JSON, never throws for HTTP errors. */
export type RegistrationApi = (path: string, init?: { method?: string; body?: unknown }) => Promise<{ ok: boolean; status: number; data: any }>
export declare const websiteApi: RegistrationApi
export declare const PaymentBox: ComponentType<{ payment: any; text: any; token?: string; api?: RegistrationApi; openUrl?: (url: string) => void }>
declare const RegistrationForm: ComponentType<{ eventId: string | number; api?: RegistrationApi; openUrl?: (url: string) => void }>
export default RegistrationForm
