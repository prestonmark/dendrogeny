import { handle } from '@hono/aws-lambda'
import { createApp } from './app.ts'

/** Entry point for the API Lambda, invoked by API Gateway HTTP API (payload format 2.0). */
export const handler = handle(createApp())
