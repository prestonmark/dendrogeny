module "environment" {
  source = "../../modules/environment"

  environment = "dev"
  domain      = var.domain
}
