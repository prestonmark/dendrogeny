# Partial configuration: bucket, region and locking come from -backend-config
# (../backend.hcl locally, the TF_STATE_BUCKET variable in GitHub Actions).
# The deploy role for dev can only read and write state under "dev/".
terraform {
  backend "s3" {
    key = "dev/terraform.tfstate"
  }
}
