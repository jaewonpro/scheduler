export function trackCurrentHour(surface) {
  const document = surface.ownerDocument
  let timer

  function update() {
    clearTimeout(timer)
    if (document.hidden) return
    const now = new Date()
    surface.style.setProperty('--current-hour', String(now.getHours()))
    const untilNextHour = (60 - now.getMinutes()) * 60_000 - now.getSeconds() * 1000 - now.getMilliseconds()
    timer = setTimeout(update, untilNextHour)
  }

  update()
  document.addEventListener('visibilitychange', update)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', update)
    surface.style.removeProperty('--current-hour')
  }
}
