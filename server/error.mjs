export class ApiError extends Error {
  constructor(status, message, details) {
    super(message)
    this.status = status
    if (details !== undefined) this.details = details
  }
}
