import { z } from 'zod'

/**
 * Settings read from /config.json at startup, so one build serves every environment. The
 * deploy workflow writes the file from Terraform outputs (scripts/web-config.ts); for local
 * development, `pnpm --filter @dendrogeny/web config:dev` writes public/config.json.
 */
export const appConfigSchema = z.object({
  siteName: z.string().min(1),
  /** Where the privacy policy sends questions and removal requests. */
  contactEmail: z.email(),
  /** Who built the site, named on the About page (#179). */
  creatorName: z.string().trim().min(1).max(80),
  /** Cognito's managed sign-in pages, such as https://auth.example.com. */
  signInUrl: z.url({ protocol: /^https$/ }),
  clientId: z.string().min(1),
  /** Token issuer: https://cognito-idp.<region>.amazonaws.com/<user pool ID>. */
  issuer: z.url({ protocol: /^https$/ }),
})

export type AppConfig = z.infer<typeof appConfigSchema>

export async function loadConfig(fetchFn: typeof fetch = fetch): Promise<AppConfig> {
  const response = await fetchFn('/config.json', { cache: 'no-store' })
  if (!response.ok) throw new Error(`config.json returned ${String(response.status)}`)
  return appConfigSchema.parse(await response.json())
}
