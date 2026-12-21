# Partial configuration: bucket, region and locking come from backend.hcl (not committed).
# On the very first apply the state bucket does not exist yet; see README.md for the one-time steps.
terraform {
  backend "s3" {
    key = "bootstrap/terraform.tfstate"
  }
}
