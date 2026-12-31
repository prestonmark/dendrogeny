# Everything one environment deploys. The dev and prod roots call this module with
# different variables, so the two environments can't drift apart.

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

locals {
  name_prefix = "${var.project}-${var.environment}"

  # Created by infra/bootstrap; every application role must carry it.
  permissions_boundary_arn = "arn:${data.aws_partition.current.partition}:iam::${data.aws_caller_identity.current.account_id}:policy/${var.project}-boundary-${var.environment}"

  # Built by `pnpm build`. Relative, so plans match on every machine.
  lambda_dist_dir    = "${path.root}/../../../apps/api/dist"
  log_retention_days = var.environment == "prod" ? 30 : 14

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

module "transfers" {
  source = "../transfers"

  name_prefix  = local.name_prefix
  site_address = local.site_address
}

module "media" {
  source = "../media"

  name_prefix  = local.name_prefix
  site_address = local.site_address
}

module "web" {
  source = "../web"

  name_prefix     = local.name_prefix
  site_address    = local.site_address
  auth_address    = local.auth_address
  certificate_arn = module.certificate.arn
  api_domain_name = module.api.api_domain_name
  upload_origin   = module.transfers.upload_origin
  media_origin    = module.media.origin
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
  site_record_id      = module.web.site_record_id
  auth_address        = local.auth_address
  certificate_arn     = module.certificate.arn
  zone_id             = data.cloudflare_zone.this.id
  email_identity_arn  = module.email.identity_arn
  sender_address      = module.email.sender_address
  allow_localhost     = var.environment == "dev"
  deletion_protection = var.deletion_protection

  google_client_id         = var.google_client_id
  google_client_secret     = var.google_client_secret
  lambda_dist_dir          = local.lambda_dist_dir
  permissions_boundary_arn = local.permissions_boundary_arn
  log_retention_days       = local.log_retention_days
}

module "api" {
  source = "../api"

  name_prefix              = local.name_prefix
  lambda_dist_dir          = local.lambda_dist_dir
  permissions_boundary_arn = local.permissions_boundary_arn
  log_retention_days       = local.log_retention_days
  # The deploy role may only manage log groups under /<project>/<env>/ (infra/bootstrap).
  access_log_group_name = "/${var.project}/${var.environment}/api-access"

  table_name            = module.data.table_name
  table_arn             = module.data.table_arn
  transfers_bucket_name = module.transfers.bucket_name
  transfers_bucket_arn  = module.transfers.bucket_arn
  media_bucket_name     = module.media.bucket_name
  media_bucket_arn      = module.media.bucket_arn
  clear_function_name   = module.clear.function_name
  clear_function_arn    = module.clear.function_arn
  import_function_name  = module.import.function_name
  import_function_arn   = module.import.function_arn
  user_pool_id          = module.auth.user_pool_id
  user_pool_arn         = module.auth.user_pool_arn
  site_name             = var.site_name
  site_url              = "https://${local.site_address}"
  email_identity_arn    = module.email.identity_arn
  sender_address        = module.email.sender_address
  issuer                = module.auth.issuer
  audience              = [module.auth.web_client_id]
}

module "clear" {
  source = "../clear"

  name_prefix              = local.name_prefix
  lambda_dist_dir          = local.lambda_dist_dir
  permissions_boundary_arn = local.permissions_boundary_arn
  log_retention_days       = local.log_retention_days

  table_name = module.data.table_name
  table_arn  = module.data.table_arn
}

module "history" {
  source = "../history"

  name_prefix              = local.name_prefix
  lambda_dist_dir          = local.lambda_dist_dir
  permissions_boundary_arn = local.permissions_boundary_arn
  log_retention_days       = local.log_retention_days

  table_name = module.data.table_name
  table_arn  = module.data.table_arn
  stream_arn = module.data.stream_arn

  media_bucket_name = module.media.bucket_name
  media_bucket_arn  = module.media.bucket_arn
}

module "import" {
  source = "../import"

  name_prefix              = local.name_prefix
  lambda_dist_dir          = local.lambda_dist_dir
  permissions_boundary_arn = local.permissions_boundary_arn
  log_retention_days       = local.log_retention_days

  table_name            = module.data.table_name
  table_arn             = module.data.table_arn
  transfers_bucket_name = module.transfers.bucket_name
  transfers_bucket_arn  = module.transfers.bucket_arn
  media_bucket_name     = module.media.bucket_name
  media_bucket_arn      = module.media.bucket_arn
}
