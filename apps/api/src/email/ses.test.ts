import { SendEmailCommand } from '@aws-sdk/client-sesv2'
import { describe, expect, it } from 'vitest'
import { createSesMailer, type SesClient } from './ses.ts'

// Sending through SES from the site's own address (ADR 0012, #118).

const FROM = 'Example Family Tree <noreply@tree.example.com>'

function fakeClient(fail?: Error) {
  const sent: SendEmailCommand[] = []
  const client: SesClient = {
    send(command: SendEmailCommand) {
      sent.push(command)
      return fail ? Promise.reject(fail) : Promise.resolve({ MessageId: 'id-1', $metadata: {} })
    },
  }
  return { client, sent }
}

describe('createSesMailer', () => {
  it('sends a plain text and an HTML part, in UTF-8, from the site to one address', async () => {
    const { client, sent } = fakeClient()
    await createSesMailer({ client, from: FROM }).send({
      to: 'person@example.com',
      subject: 'Subject – with a dash',
      text: 'Text',
      html: '<p>HTML</p>',
    })
    expect(sent.map((command) => command.input)).toEqual([
      {
        FromEmailAddress: FROM,
        Destination: { ToAddresses: ['person@example.com'] },
        Content: {
          Simple: {
            Subject: { Data: 'Subject – with a dash', Charset: 'UTF-8' },
            Body: {
              Text: { Data: 'Text', Charset: 'UTF-8' },
              Html: { Data: '<p>HTML</p>', Charset: 'UTF-8' },
            },
          },
        },
      },
    ])
  })

  it('passes a failure on, so the API can say the email was not sent', async () => {
    const { client } = fakeClient(
      Object.assign(new Error('Throttled'), { name: 'TooManyRequestsException' }),
    )
    await expect(
      createSesMailer({ client, from: FROM }).send({
        to: 'a@example.com',
        subject: 's',
        text: 't',
        html: 'h',
      }),
    ).rejects.toThrow('Throttled')
  })
})
