/** One email to one address, with a plain text and an HTML part. */
export interface Email {
  to: string
  subject: string
  text: string
  html: string
}

/** Sends email (ADR 0012). Route handlers only see this interface; SES code stays in ses.ts. */
export interface Mailer {
  /** Sends the email, or throws when it couldn't be sent. */
  send(email: Email): Promise<void>
}
