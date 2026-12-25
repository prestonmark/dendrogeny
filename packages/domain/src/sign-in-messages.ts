/**
 * Messages the pre-sign-up trigger rejects a sign-in with. Cognito passes them back to the web
 * app, which shows only these, never other text from the address bar, so a crafted link
 * can't put words on the site.
 */
export const SIGN_IN_MESSAGES = {
  uninvited: "This email address hasn't been invited.",
  unverified: "Google hasn't verified this email address.",
  disabled: 'This account has been turned off. Ask the person who invited you.',
  invitationOnly: 'Sign-up is by invitation only.',
  unavailable: "Sign-in isn't available right now. Please try again later.",
} as const

export type SignInMessage = (typeof SIGN_IN_MESSAGES)[keyof typeof SIGN_IN_MESSAGES]
