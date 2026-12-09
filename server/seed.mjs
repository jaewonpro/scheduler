// Calendar fixtures adapted from vkurko/calendar (see EventCalendar-LICENSE).
export function seedEvents() {
  const sunday = new Date()
  sunday.setDate(sunday.getDate() - sunday.getDay())
  sunday.setHours(0, 0, 0, 0)

  function at(day, hour, minutes = 0) {
    const date = new Date(sunday)
    date.setDate(date.getDate() + day)
    date.setHours(hour, minutes, 0, 0)
    return date.toISOString()
  }

  return [
    { id: 1, start: at(1, 9), end: at(1, 11), title: 'Team stand-up' },
    { id: 2, start: at(1, 13), end: at(1, 15, 30), title: 'Design review' },
    { id: 3, start: at(2, 10), end: at(2, 12), title: 'Sprint planning' },
    { id: 4, start: at(3, 9, 30), end: at(3, 10, 30), title: 'Dentist' },
    { id: 5, start: at(3, 14), end: at(3, 17), title: 'Deep work' },
    { id: 6, start: at(4, 11), end: at(4, 12), title: '1:1 with Ann' },
    { id: 7, start: at(4, 16), end: at(4, 18), title: 'Code review' },
    { id: 8, start: at(5, 12), end: at(5, 13), title: 'Lunch with Bob' },
    { id: 9, start: at(5, 15), end: at(5, 16, 30), title: 'Retrospective' },
    { id: 10, start: at(2, 0), end: at(5, 0), title: 'Conference week' },
    { id: 11, start: at(6, 10), end: at(6, 13), title: 'Brunch & board games' },
    { id: 12, start: at(-5, 10), end: at(-5, 12), title: 'Quarterly review' },
    { id: 13, start: at(-3, 15), end: at(-3, 17), title: 'Workshop' },
    { id: 14, start: at(8, 9), end: at(8, 10), title: 'Kick-off' },
    { id: 15, start: at(10, 0), end: at(12, 0), title: 'Offsite' },
    { id: 16, start: at(11, 14), end: at(11, 16), title: 'Interview' },
  ]
}
