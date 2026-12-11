const prefix = 'calendar.lastView.'

export function lastView(section, choices) {
  try {
    const value = localStorage.getItem(prefix + section)
    if (choices.includes(value)) return value
  } catch {
    // The default view also works with browser storage disabled.
  }
  return null
}

export function rememberView(section, value) {
  try {
    localStorage.setItem(prefix + section, value)
  } catch {
    // Navigation still works for this visit.
  }
}
