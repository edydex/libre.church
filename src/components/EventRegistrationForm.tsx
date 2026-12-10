'use client'

// The sign-up form itself is shared with the libre.church app (packages/calendar-ui/RegistrationForm.jsx);
// on the website it calls this server directly.
import RegistrationForm, { PaymentBox as SharedPaymentBox } from '../../packages/calendar-ui/RegistrationForm.jsx'
import type { PaymentDetails } from '../lib/eventRegistration'
import type { PublicText } from './eventRegistrationText'

export function PaymentBox(props: { payment: PaymentDetails; text: PublicText; token?: string }) {
  return <SharedPaymentBox {...props} />
}

export default function EventRegistrationForm({ eventId }: { eventId: string | number }) {
  return <RegistrationForm eventId={eventId} />
}
