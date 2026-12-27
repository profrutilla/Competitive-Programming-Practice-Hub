// Codes: login_required, challenge, offline, not_found, form_changed, rejected, timeout, unknown.
export class OjError extends Error {
  constructor(code, message, { maybeSubmitted = false } = {}) {
    super(message);
    this.code = code;
    this.maybeSubmitted = maybeSubmitted;
  }
}
