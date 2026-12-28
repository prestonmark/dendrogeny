import { SendEmailCommand, type SendEmailCommandOutput } from '@aws-sdk/client-sesv2'
import type { Mailer } from './mailer.ts'

/** The subset of SESv2Client used here, so tests can fake it. */
export interface SesClient {
  send(command: SendEmailCommand): Promise<SendEmailCommandOutput>
}

export interface SesMailerOptions {
  client: SesClient
  /** The sender, such as `Site name <noreply@example.com>`, at the environment's SES identity. */
  from: string
}

const UTF8 = 'UTF-8'

/** Sends email through SES, from the site's own address. */
export function createSesMailer({ client, from }: SesMailerOptions): Mailer {
  return {
    async send({ to, subject, text, html }) {
      await client.send(
        new SendEmailCommand({
          FromEmailAddress: from,
          Destination: { ToAddresses: [to] },
          Content: {
            Simple: {
              Subject: { Data: subject, Charset: UTF8 },
              Body: {
                Text: { Data: text, Charset: UTF8 },
                Html: { Data: html, Charset: UTF8 },
              },
            },
          },
        }),
      )
    },
  }
}
