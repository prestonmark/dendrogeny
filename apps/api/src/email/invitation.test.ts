import { describe, expect, it } from 'vitest'
import { invitationEmail, type InvitationEmailOptions } from './invitation.ts'

// The invitation email (ADR 0012, #118): it names only the tree, the site and the role.

const SITE = { name: 'Example Family Tree', url: 'https://tree.example.com' }

function email(overrides: Partial<InvitationEmailOptions> = {}) {
  return invitationEmail({
    kind: 'invited',
    treeName: 'Quillfeather family',
    role: 'viewer',
    site: SITE,
    ...overrides,
  })
}

describe('invitationEmail', () => {
  it('invites someone new to the tree on the site', () => {
    const { subject, text, html } = email()
    expect(subject).toBe("You're invited to Quillfeather family on Example Family Tree")
    for (const part of [text, html]) {
      expect(part).toContain('Quillfeather family')
      expect(part).toContain('Example Family Tree')
      expect(part).toContain(SITE.url)
    }
  })

  it('tells someone with an account already that they have been added', () => {
    const { subject, text } = email({ kind: 'added' })
    expect(subject).toBe("You've been added to Quillfeather family on Example Family Tree")
    expect(text).toMatch(/added you to/)
  })

  it('says how to sign in: a code by email, or Google, and no password', () => {
    const { text, html } = email()
    for (const part of [text, html]) {
      expect(part).toMatch(/code/)
      expect(part).toMatch(/Google/)
      expect(part).toMatch(/no password/i)
    }
  })

  it.each([
    ['viewer', /look through the tree/],
    ['editor', /add to it and change it/],
    ['owner', /invite others/],
  ] as const)('says what a %s can do', (role, words) => {
    expect(email({ role }).text).toMatch(words)
  })

  it('links to the site in the HTML part', () => {
    expect(email().html).toContain(`href="${SITE.url}"`)
  })

  it('points to the getting-started help page (#126)', () => {
    const { text, html } = email()
    expect(text).toContain(`There's a short guide to getting started at ${SITE.url}/help.`)
    expect(html).toContain(`<a href="${SITE.url}/help">${SITE.url}/help</a>`)
  })

  it('makes one help address whether or not the site address ends with a slash', () => {
    const { text } = email({ site: { ...SITE, url: `${SITE.url}/` } })
    expect(text).toContain(`${SITE.url}/help.`)
    expect(text).not.toContain('//help')
  })

  it("escapes the tree's name in the HTML part, the only text an owner chooses", () => {
    const { html, text } = email({ treeName: '<a href="https://bad.example">Win</a> & co' })
    expect(html).not.toContain('<a href="https://bad.example">')
    expect(html).toContain('&lt;a href=&quot;https://bad.example&quot;&gt;Win&lt;/a&gt; &amp; co')
    // Plain text is shown as it is, so the name stays as typed there.
    expect(text).toContain('<a href="https://bad.example">Win</a> & co')
  })

  it('keeps line breaks and other control characters out of the subject', () => {
    const { subject } = email({ treeName: 'First\r\nBcc: someone@example.com\tline' })
    expect(subject).not.toMatch(/[\r\n\t]/)
    expect(subject).toContain('First Bcc: someone@example.com line')
  })

  it('names no one: only the tree, the site and the role', () => {
    const { subject, text, html } = email()
    const all = [subject, text, html].join('\n')
    // The only address in it is the site's own.
    expect(all.match(/[\w.+-]+@[\w-]+\.[\w.]+/g)).toBeNull()
  })
})
