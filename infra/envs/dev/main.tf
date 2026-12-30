module "environment" {
  source = "../../modules/environment"

  providers = {
    aws           = aws
    aws.us_east_1 = aws.us_east_1
  }

  environment   = "dev"
  domain        = var.domain
  site_name     = var.site_name
  contact_email = var.contact_email
  creator_name  = var.creator_name

  google_client_id     = var.google_client_id
  google_client_secret = var.google_client_secret

  deletion_protection = false
}
