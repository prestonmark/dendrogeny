// Lambda entry point for the Cognito pre-sign-up trigger.
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider'
import { createCognitoDirectory } from './cognito-directory.ts'
import { createPreSignUpHandler } from './pre-sign-up.ts'

const client = new CognitoIdentityProviderClient({})

export const handler = createPreSignUpHandler({
  directory: createCognitoDirectory(client),
  log: (entry) => {
    console.log(JSON.stringify({ trigger: 'pre-sign-up', ...entry }))
  },
})
