import type { Role } from '@dendrogeny/domain'

/** The site's name and address, as the environment sets them. */
export interface Site {
  name: string
  url: string
}

export interface InvitationEmailOptions {
  /** invited: their account is new. added: they had one already. */
  kind: 'invited' | 'added'
  treeName: string
  role: Role
  site: Site
}

/** What each role can do, finishing "As a <role>, you can …". */
const ROLE_LINES: Record<Role, string> = {
  viewer: 'look through the tree and the people in it.',
  editor: 'look through the tree, and add to it and change it.',
  owner: 'look through the tree, change it, and invite others to it.',
}

const ARTICLES: Record<Role, string> = {
  viewer: 'a viewer',
  editor: 'an editor',
  owner: 'an owner',
}

/** Control characters and line separators, which have no place in a subject line. */
// eslint-disable-next-line no-control-regex -- matching them is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g

/** The text on one line, so nothing in it can start a header of its own. */
const oneLine = (text: string) => text.replace(CONTROL, ' ')

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char)

/**
 * The email inviting someone to a tree, or telling them they've been added (ADR 0012). It names
 * only the tree, the site and the role: not who sent it, nor anyone in the tree. The tree's
 * name is the only text an owner chooses; it's kept to one line, and escaped in the HTML.
 */
export function invitationEmail({ kind, treeName, role, site }: InvitationEmailOptions) {
  const tree = oneLine(treeName)
  const siteName = oneLine(site.name)

  const subject =
    kind === 'invited'
      ? `You're invited to ${tree} on ${siteName}`
      : `You've been added to ${tree} on ${siteName}`

  const opening = (name: string, on: string) =>
    kind === 'invited'
      ? `You've been invited to ${name}, a family tree on ${on}. Only the people invited to it can see it.`
      : `An owner of ${name} has added you to the tree on ${on}. You'll find it there next time you sign in.`
  const roleLine = `As ${ARTICLES[role]}, you can ${ROLE_LINES[role]}`
  const signIn = (address: string) =>
    `To sign in, go to ${address} and enter this email address. We'll send you a code to type in: there's no password. If this is a Google address, you can sign in with Google instead.`
  const guide = (address: string) => `There's a short guide to getting started at ${address}.`
  const ignore = "If you weren't expecting this email, you can ignore it."
  // The help page (#126), whether or not the site's address ends with a slash.
  const helpUrl = new URL('/help', site.url).href

  const text = [
    'Hello,',
    opening(tree, siteName),
    roleLine,
    signIn(site.url),
    guide(helpUrl),
    ignore,
    siteName,
  ].join('\n\n')

  const url = escapeHtml(site.url)
  const link = `<a href="${url}">${url}</a>`
  const help = escapeHtml(helpUrl)
  const html = [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head><meta charset="utf-8"><title>' + escapeHtml(subject) + '</title></head>',
    '<body style="font-family: system-ui, sans-serif; line-height: 1.5; color: #1a1a1a;">',
    ...[
      'Hello,',
      opening(`<strong>${escapeHtml(tree)}</strong>`, escapeHtml(siteName)),
      escapeHtml(roleLine),
      signIn(link),
      guide(`<a href="${help}">${help}</a>`),
      escapeHtml(ignore),
      escapeHtml(siteName),
    ].map((paragraph) => `<p>${paragraph}</p>`),
    '</body>',
    '</html>',
  ].join('\n')

  return { subject, text, html }
}
