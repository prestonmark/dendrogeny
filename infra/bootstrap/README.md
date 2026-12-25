# Bootstrap stack

Applied once by hand, with administrator access, before any automated deploys. It creates:

- the S3 bucket holding Terraform state for every stack (versioned, encrypted, private, with S3-native locking)
- the GitHub Actions OIDC provider, and a deploy role per environment (`dev`, `prod`)
- a permissions boundary per environment, which every application role must carry
- an account-wide monthly budget with email alerts at $5 and $10

The reasoning is in [ADR 0004](../../docs/adr/0004-ci-cd-and-aws-access.md).

## Before you start

- Terraform 1.11 or later, and the AWS CLI signed in to the target account with administrator access (IAM Identity Center is better than long-lived access keys). The root user should have MFA.
- The GitHub repository must exist, because the deploy roles trust it by name.
- If the account already has the GitHub OIDC provider (`token.actions.githubusercontent.com`), set `create_github_oidc_provider = false`.

## First-time setup

Run these from this folder.

1. Fill in your settings:

   ```sh
   cp terraform.tfvars.example terraform.tfvars   # git ignores terraform.tfvars
   ```

   `github_repository` must match the repository's `owner/name` exactly as GitHub shows it.

2. Apply with local state. The state bucket doesn't exist yet, so set the backend aside for this one run:

   ```sh
   mv backend.tf backend.tf.off
   terraform init
   terraform plan -out=tfplan
   terraform apply tfplan
   ```

3. Move the state into the new bucket:

   ```sh
   mv backend.tf.off backend.tf
   cp backend.hcl.example backend.hcl            # set bucket to the state_bucket output
   terraform init -migrate-state -backend-config=backend.hcl
   ```

   Once `terraform plan` shows no changes, delete the local `terraform.tfstate` and `terraform.tfstate.backup`.

4. In GitHub, under **Settings → Environments**, create `dev` and `prod`:
   - **Deployment branches:** selected branches, `main` only.
   - **prod:** add yourself as a required reviewer.
   - **Secrets:** `AWS_DEPLOY_ROLE_ARN` set to that environment's value from the `deploy_role_arns` output. It's a secret rather than a variable because it contains the account ID, and the workflow logs of this public repository are public.

## Later changes

```sh
terraform init -backend-config=backend.hcl
terraform plan -out=tfplan
terraform apply tfplan
```

Changes here widen or narrow what deploys can do, so review the plan carefully.

## Removing it

The state bucket has `prevent_destroy` set. Destroy every other stack first, then remove the lifecycle block deliberately if you really mean to tear everything down.
