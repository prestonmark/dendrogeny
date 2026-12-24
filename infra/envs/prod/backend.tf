# Partial configuration: bucket, region and locking come from -backend-config
# (../backend.hcl locally, the TF_STATE_BUCKET variable in GitHub Actions).
# The deploy role for prod can only read and write state under "prod/".
terraform {
  backend "s3" {
    key = "prod/terraform.tfstate"
  }
}
