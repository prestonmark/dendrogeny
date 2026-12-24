module "environment" {
  source = "../../modules/environment"

  environment = "dev"
  domain      = var.domain

  deletion_protection = false
}
