const delay = 2000

export function createAutosave({ save, onPending }) {
  let dirty = false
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
    clearTimeout(timer)
    timer = null
    dirty = false
    due = null
    request = Promise.resolve()
      .then(() => !disposed && save())
      .then(Boolean, () => false)
      .then(saved => {
        request = null
        // Retain a failed draft for an explicit retry or the next edit. Only
        // edits made during this request have a new automatic save deadline.
        if (!saved) dirty = true
        schedule()
        return saved
      })
    updateIndicator()
    return request
  }

  function changed() {
    if (disposed) return
    dirty = true
    due = Date.now() + delay
    schedule()
  }

  async function flush() {
    // A caller leaving the editor must wait for edits made during a write too.
    while (!disposed && (dirty || request)) {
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

  return { changed, flush, pause, resume, dispose }
}
