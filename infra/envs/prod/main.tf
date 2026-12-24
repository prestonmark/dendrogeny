module "environment" {
  source = "../../modules/environment"

  environment = "prod"
  domain      = var.domain

  deletion_protection = true
}
