# Everything one environment deploys. The dev and prod roots call this module with
# different variables, so the two environments can't drift apart.

locals {
  name_prefix = "${var.project}-${var.environment}"

  # Prod lives on the domain itself; other environments on a subdomain named after them.
  site_address = var.environment == "prod" ? var.domain : "${var.environment}.${var.domain}"
  auth_address = "auth.${local.site_address}"
}

# DNS is hosted by Cloudflare, which the registrar requires (ADR 0006). The zone itself
# is managed in Cloudflare's dashboard; Terraform only manages records in it.
data "cloudflare_zone" "this" {
  filter = {
    name = var.domain
  }
}

module "certificate" {
  source = "../certificate"

  providers = {
    aws = aws.us_east_1
  }

  name                      = "${local.name_prefix}-site"
  domain_name               = local.site_address
  subject_alternative_names = [local.auth_address]
  zone_id                   = data.cloudflare_zone.this.id
}

module "data" {
  source = "../data"

  name_prefix         = local.name_prefix
  deletion_protection = var.deletion_protection
}

module "web" {
  source = "../web"

  name_prefix     = local.name_prefix
  site_address    = local.site_address
  auth_address    = local.auth_address
  certificate_arn = module.certificate.arn
  zone_id         = data.cloudflare_zone.this.id
}

module "email" {
  source = "../email"

  name_prefix   = local.name_prefix
  domain        = var.domain
  sender_domain = local.site_address
  zone_id       = data.cloudflare_zone.this.id
  manage_dmarc  = var.environment == "prod"
}

module "auth" {
  source = "../auth"

  name_prefix         = local.name_prefix
  site_name           = var.site_name
  site_address        = local.site_address
  auth_address        = local.auth_address
  certificate_arn     = module.certificate.arn
  zone_id             = data.cloudflare_zone.this.id
  email_identity_arn  = module.email.identity_arn
  sender_address      = module.email.sender_address
  allow_localhost     = var.environment == "dev"
  deletion_protection = var.deletion_protection

  # Cognito only accepts auth.<env address> once <env address> itself resolves.
  depends_on = [module.web]
}
