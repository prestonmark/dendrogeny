import type { Email, Mailer } from './mailer.ts'

/**
 * A mailer for tests and the local server that keeps what it sends instead of sending it.
 * Set `failing` to make sending fail, as SES can.
 */
export function createMemoryMailer(): Mailer & { sent: Email[]; failing: boolean } {
  const mailer = {
    sent: [] as Email[],
    failing: false,
    send(email: Email) {
      if (mailer.failing) return Promise.reject(new Error('Email not sent'))
      mailer.sent.push(email)
      return Promise.resolve()
    },
  }
  return mailer
}
