/** ✓ accepted, ? waiting, ✕ declined, as a small coloured mark. */
export default function StatusMark({ status }) {
  const mark = status === 'accepted' ? '✓' : status === 'declined' ? '✕' : '?'
  const label = status === 'accepted' ? 'Accepted' : status === 'declined' ? 'Declined' : 'Waiting for an answer'
  return <span className={`mark mark--${status}`} role="img" aria-label={label}>{mark}</span>
}
