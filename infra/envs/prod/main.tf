module "environment" {
  source = "../../modules/environment"

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  environment = "prod"
  domain      = var.domain
  site_name   = var.site_name

  deletion_protection = true
}
