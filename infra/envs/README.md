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

3. In each terminal session, load it into the environment variable the Cloudflare provider reads:

   ```sh
   export CLOUDFLARE_API_TOKEN="$(security find-generic-password -a "$USER" -s dendrogeny-cloudflare-api-token -w)"
   ```

4. Plan, review, then apply:

   ```sh
   terraform -chdir=dev init -backend-config=../backend.hcl
   terraform -chdir=dev plan -out=tfplan
   terraform -chdir=dev apply tfplan
   rm dev/tfplan
   ```

Plan output shows the AWS account ID and resource ARNs. Don't paste it into issues, pull requests or other public places.

## In GitHub Actions

The deploy workflow passes the same settings without files: `-backend-config` values built from the `TF_STATE_BUCKET` repository variable, `TF_VAR_domain` from `DOMAIN`, and `CLOUDFLARE_API_TOKEN` from the environment secret.
