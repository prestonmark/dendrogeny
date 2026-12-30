# Environment stacks

`dev` and `prod` each deploy everything an environment needs by calling [`modules/environment`](../modules/environment), so the two can't drift apart. They differ only in the environment name and, later, protection settings such as deletion protection.

| Environment | Site           | Sign-in             | State key                |
| ----------- | -------------- | ------------------- | ------------------------ |
| dev         | `dev.<domain>` | `auth.dev.<domain>` | `dev/terraform.tfstate`  |
| prod        | `<domain>`     | `auth.<domain>`     | `prod/terraform.tfstate` |

DNS records live in Cloudflare ([ADR 0006](../../docs/adr/0006-domain-layout-and-cloudflare-dns.md)). AWS resources are in us-east-2, except the certificates, which CloudFront and Cognito need in us-east-1 ([ADR 0007](../../docs/adr/0007-region-us-east-2.md)).

**Prod is deployed only by the GitHub deploy workflow**, never from a workstation or an AI session. Dev can be applied locally, as below.

## Applying dev from a workstation

You need Terraform 1.11 or later, the AWS CLI signed in to the project account, and the Cloudflare API token (DNS edit on the domain's zone only).

1. One-time settings, from this folder (git ignores both files):

   ```sh
   cp backend.hcl.example backend.hcl                  # bucket = the bootstrap state_bucket output
   cp dev/terraform.tfvars.example dev/terraform.tfvars  # domain = the registered domain
   ```

2. Store the Cloudflare token in the macOS Keychain once, so it never sits in a file or your shell history. The command prompts for it:

   ```sh
   security add-generic-password -a "$USER" -s dendrogeny-cloudflare-api-token -w
   ```

3. Store this environment's Google client secret the same way (from the Google Cloud console; the GitHub secret can't be read back):

   ```sh
   security add-generic-password -a "$USER" -s dendrogeny-google-client-secret-dev -w
   ```

4. In each terminal session, load the secrets and the Google client ID into the environment variables Terraform reads:

   ```sh
   export CLOUDFLARE_API_TOKEN="$(security find-generic-password -a "$USER" -s dendrogeny-cloudflare-api-token -w)"
   export TF_VAR_google_client_secret="$(security find-generic-password -a "$USER" -s dendrogeny-google-client-secret-dev -w)"
   export TF_VAR_google_client_id="$(gh variable get GOOGLE_CLIENT_ID --env dev)"
   ```

5. Build the Lambda functions, which Terraform zips from `apps/api/dist`:

   ```sh
   pnpm build
   ```

6. Plan, review, then apply:

   ```sh
   terraform -chdir=dev init -backend-config=../backend.hcl
   terraform -chdir=dev plan -out=tfplan
   terraform -chdir=dev apply tfplan
   rm dev/tfplan
   ```

   The plan records a hash of each function's zip, which the plan step writes into `apps/api/dist`. Don't run `pnpm build` or `pnpm check` between plan and apply: they rebuild `dist`, the zip disappears, and the apply fails.

Plan output shows the AWS account ID and resource ARNs. Don't paste it into issues, pull requests or other public places.

**The first apply of a new environment can stop at the user pool** with "Email address is not verified". The same apply creates the SES identity, and SES takes a few minutes to verify it through its DKIM records, but Cognito checks straight away. Check with `aws sesv2 get-email-identity --email-identity <sender domain>` until `VerifiedForSendingStatus` is true, then apply again (in GitHub, re-run the failed job): Terraform carries on from where it stopped.

## In GitHub Actions

The deploy workflow (`.github/workflows/deploy.yml`) passes the same settings without files:

- `-backend-config` values built from the `TF_STATE_BUCKET` repository secret.
- `TF_VAR_domain`, `TF_VAR_site_name` and `TF_VAR_contact_email` from the `DOMAIN`, `SITE_NAME` and `CONTACT_EMAIL` repository secrets.
- `TF_VAR_creator_name` from the `CREATOR_NAME` repository variable: the name on the public About page, so it needn't be hidden.
- `TF_VAR_google_client_id` from the environment variable `GOOGLE_CLIENT_ID`.
- `CLOUDFLARE_API_TOKEN`, `TF_VAR_google_client_secret` and the deploy role from the environment secrets `CLOUDFLARE_API_TOKEN`, `GOOGLE_CLIENT_SECRET` and `AWS_DEPLOY_ROLE_ARN`.

The domain, site name, contact address, state bucket and role are secrets even though they aren't passwords: workflow logs of this public repository are public, and GitHub hides only secrets. The workflow builds once, then plans and applies each environment in one job, because the plan records hashes of the function zips that Terraform writes during the plan. For prod it stops if the plan deletes or replaces anything, unless the workflow is started by hand with **allow-destroy**.
