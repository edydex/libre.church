/** The number of the camp in this practice church. A new church starts empty, and then starts over with the camp; one that has it stays as it is. */
export const campOf = desk => desk.evaluate(async () => {
  const camp = async () => (await fetch('/__sandbox/state').then(answer => answer.json())).forms.find(form => /camp/i.test(form.title))?.id, there = await camp()
  if (there) return there
  const answer = await fetch('/__sandbox/start-over', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: 'camp' }) })
  if (!answer.ok) throw new Error((await answer.json()).error)
  return camp()
})
