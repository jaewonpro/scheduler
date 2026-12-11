const delay = 2000

export function createAutosave({ save, onPending, onInterrupted }) {
  let dirty = false
  let offline = false
  let disconnects = 0
  let paused = false
  let disposed = false
  let pending = false
  let due = null
  let timer = null
  let request = null

  function updateIndicator() {
    const active = !disposed && (due !== null || request !== null)
    if (pending !== active) {
      pending = active
      onPending(active)
    }
  }

  function schedule() {
    clearTimeout(timer)
    timer = null
    if (!disposed && !paused && !request && due !== null) {
      const remaining = Math.max(0, Math.min(delay, due - Date.now()))
      timer = setTimeout(write, remaining)
    }
    updateIndicator()
  }

  function write() {
    const startedAt = disconnects
    clearTimeout(timer)
    timer = null
    dirty = false
    due = null
    request = Promise.resolve()
      .then(() => !disposed && !offline && startedAt === disconnects && save())
      .then(Boolean, () => false)
      .then(saved => {
        request = null
        // Retain a failed draft for an explicit retry or the next edit. Only
        // edits made during this request have a new automatic save deadline.
        if (!saved) dirty = true
        else if (!dirty) onInterrupted?.(false)
        schedule()
        return saved
      })
    updateIndicator()
    return request
  }

  function changed() {
    if (disposed) return
    dirty = true
    due = offline ? null : Date.now() + delay
    onInterrupted?.(offline)
    schedule()
  }

  // Disconnecting cancels the deadline, not the draft. Reconnecting alone
  // must never replay a write whose outcome might be unknown.
  function setOffline(value) {
    if (disposed || offline === value) return
    offline = value
    if (!offline) return
    disconnects++
    due = null
    if (dirty || request) onInterrupted?.(true)
    schedule()
  }

  async function flush() {
    // Drain edits made during a write only if the connection stayed up.
    const startedAt = disconnects
    while (!disposed && (dirty || request)) {
      if (!request && (offline || startedAt !== disconnects)) return false
      if (!await (request ?? write())) return false
    }
    return !disposed
  }

  function pause() {
    paused = true
    schedule()
  }

  function resume() {
    if (!paused || disposed) return
    paused = false
    if (due !== null) due = Date.now() + delay
    schedule()
  }

  function dispose() {
    disposed = true
    schedule()
  }

  return { changed, flush, pause, resume, setOffline, dispose }
}
