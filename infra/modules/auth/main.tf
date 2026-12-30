# Invitation-only sign-in for one environment (ADR 0003): a Cognito user pool with emailed
# codes, passkeys and Google, managed sign-in pages on auth.<env address>, and a public client
# for the web app. A pre-sign-up trigger only lets invited people in, and links a Google
# account to the invited user with the same email.

data "aws_region" "current" {}

locals {
  pool_name = "${var.name_prefix}-users"

  local_app_origin = "http://localhost:5173"
  callback_urls = concat(
    ["https://${var.site_address}/auth/callback"],
    var.allow_localhost ? ["${local.local_app_origin}/auth/callback"] : [],
  )
  # The home page, and the goodbye page after deleting an account (#121).
  logout_urls = concat(
    ["https://${var.site_address}/", "https://${var.site_address}/goodbye"],
    var.allow_localhost ? ["${local.local_app_origin}/", "${local.local_app_origin}/goodbye"] : [],
  )
}

resource "aws_cognito_user_pool" "this" {
  name                = local.pool_name
  user_pool_tier      = "ESSENTIALS"
  deletion_protection = var.deletion_protection ? "ACTIVE" : "INACTIVE"

  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]

  username_configuration {
    case_sensitive = false
  }

  # Only administrators (the invite script) create users; nobody can sign up.
  admin_create_user_config {
    allow_admin_create_user_only = true
  }

  # Cognito requires PASSWORD among the first factors. Users never have a password: the
  # invite script creates them without one and sends no Cognito invitation email.
  sign_in_policy {
    allowed_first_auth_factors = ["EMAIL_OTP", "WEB_AUTHN", "PASSWORD"]
  }

  # With a custom domain, the passkey relying party must be that domain.
  web_authn_configuration {
    relying_party_id  = var.auth_address
    user_verification = "preferred"
  }

  password_policy {
    minimum_length                   = 16
    require_lowercase                = true
    require_uppercase                = true
    require_numbers                  = true
    require_symbols                  = true
    temporary_password_validity_days = 7
  }

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  # A changed email address only takes effect once the new address is verified.
  user_attribute_update_settings {
    attributes_require_verification_before_update = ["email"]
  }

  email_configuration {
    email_sending_account = "DEVELOPER"
    source_arn            = var.email_identity_arn
    from_email_address    = "${var.site_name} <${var.sender_address}>"
  }

  lambda_config {
    pre_sign_up = module.pre_sign_up.function_arn
  }

  tags = {
    Name = local.pool_name
  }
}

# prevent_destroy can't depend on a variable, so prod adds this guard instead of a second
# copy of the pool. Any plan that would destroy or replace the pool would replace the guard,
# which prevent_destroy refuses. Cognito's own deletion protection backs it up.
resource "terraform_data" "deletion_guard" {
  count = var.deletion_protection ? 1 : 0

  triggers_replace = aws_cognito_user_pool.this.id

  lifecycle {
    prevent_destroy = true
  }
}

module "pre_sign_up" {
  source = "../function"

  name                     = "${var.name_prefix}-pre-sign-up"
  description              = "Lets only invited people sign in, and links Google accounts to them"
  source_dir               = "${var.lambda_dist_dir}/pre-sign-up"
  permissions_boundary_arn = var.permissions_boundary_arn
  log_retention_days       = var.log_retention_days
  timeout                  = 5 # Cognito waits at most 5 seconds for a trigger
}

# The trigger only reads users and links identities, in this pool.
data "aws_iam_policy_document" "pre_sign_up" {
  statement {
    actions   = ["cognito-idp:ListUsers", "cognito-idp:AdminLinkProviderForUser"]
    resources = [aws_cognito_user_pool.this.arn]
  }
}

resource "aws_iam_role_policy" "pre_sign_up" {
  name   = "link-invited-users"
  role   = module.pre_sign_up.role_name
  policy = data.aws_iam_policy_document.pre_sign_up.json
}

resource "aws_lambda_permission" "pre_sign_up" {
  statement_id  = "CognitoPreSignUp"
  action        = "lambda:InvokeFunction"
  function_name = module.pre_sign_up.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.this.arn
}

# Google sign-in. email_verified is mapped so linking doesn't mark the invited user's email
# unverified, which would stop emailed codes working for them.
resource "aws_cognito_identity_provider" "google" {
  user_pool_id  = aws_cognito_user_pool.this.id
  provider_name = "Google"
  provider_type = "Google"

  provider_details = {
    client_id        = var.google_client_id
    client_secret    = var.google_client_secret
    authorize_scopes = "openid email profile"

    # Cognito fills these in for Google; declaring them keeps plans free of false changes.
    attributes_url                = "https://people.googleapis.com/v1/people/me?personFields="
    attributes_url_add_attributes = "true"
    authorize_url                 = "https://accounts.google.com/o/oauth2/v2/auth"
    oidc_issuer                   = "https://accounts.google.com"
    token_request_method          = "POST"
    token_url                     = "https://www.googleapis.com/oauth2/v4/token"
  }

  attribute_mapping = {
    username       = "sub"
    email          = "email"
    email_verified = "email_verified"
    name           = "name"
  }
}

resource "aws_cognito_user_pool_domain" "this" {
  domain                = var.auth_address
  user_pool_id          = aws_cognito_user_pool.this.id
  certificate_arn       = var.certificate_arn
  managed_login_version = 2

  # Cognito only accepts auth.<site address> once <site address> itself resolves.
  depends_on = [var.site_record_id]
}

resource "cloudflare_dns_record" "auth" {
  zone_id = var.zone_id
  name    = var.auth_address
  type    = "CNAME"
  content = aws_cognito_user_pool_domain.this.cloudfront_distribution
  ttl     = 1 # automatic
  proxied = false
  comment = "${var.name_prefix} Cognito sign-in pages (managed by Terraform)"
}

# The site's admins (ADR 0012). Cognito puts the caller's groups in the access token as
# cognito:groups, which the API reads. Only `pnpm admin`, with the owner's own credentials, adds
# or removes members: the API function's role can't.
resource "aws_cognito_user_group" "admins" {
  name         = "admins"
  user_pool_id = aws_cognito_user_pool.this.id
  description  = "Site admins: accounts and trees, never family data unless a member"
}

# The web app is a public client: authorization code flow with PKCE, no client secret.
resource "aws_cognito_user_pool_client" "web" {
  name         = "${var.name_prefix}-web"
  user_pool_id = aws_cognito_user_pool.this.id

  generate_secret                      = false
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  supported_identity_providers         = ["COGNITO", aws_cognito_identity_provider.google.provider_name]
  callback_urls                        = local.callback_urls
  logout_urls                          = local.logout_urls

  # With refresh token rotation, refreshes go through the token endpoint, and Cognito
  # rejects ALLOW_REFRESH_TOKEN_AUTH.
  explicit_auth_flows           = ["ALLOW_USER_AUTH"]
  prevent_user_existence_errors = "ENABLED"
  enable_token_revocation       = true
  auth_session_validity         = 5 # minutes to finish signing in

  access_token_validity  = 60
  id_token_validity      = 60
  refresh_token_validity = 30

  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }

  # Each refresh returns a new refresh token, so a stolen one stops working once used.
  refresh_token_rotation {
    feature                    = "ENABLED"
    retry_grace_period_seconds = 10
  }
}

locals {
  # The oak as the form logo and favicon, in each mode's accent colour (#180). branding.test.ts
  # checks they match the app's drawings and that every file here is uploaded.
  branding_assets = [
    { category = "FORM_LOGO", color_mode = "LIGHT", extension = "SVG", file = "form-logo-light.svg" },
    { category = "FORM_LOGO", color_mode = "DARK", extension = "SVG", file = "form-logo-dark.svg" },
    { category = "FAVICON_SVG", color_mode = "LIGHT", extension = "SVG", file = "favicon-light.svg" },
    { category = "FAVICON_SVG", color_mode = "DARK", extension = "SVG", file = "favicon-dark.svg" },
    { category = "FAVICON_ICO", color_mode = "LIGHT", extension = "ICO", file = "favicon.ico" },
    { category = "FAVICON_ICO", color_mode = "DARK", extension = "ICO", file = "favicon.ico" },
  ]
}

# Managed login (version 2) needs a style for each client. This one is the app's look (#180):
# its colours in light and dark mode, following the device, with the oak above the form.
# Fonts can't be changed (ADR 0003).
resource "aws_cognito_managed_login_branding" "web" {
  user_pool_id = aws_cognito_user_pool.this.id
  client_id    = aws_cognito_user_pool_client.web.id
  settings     = file("${path.module}/branding/settings.json")

  dynamic "asset" {
    for_each = local.branding_assets
    content {
      category   = asset.value.category
      color_mode = asset.value.color_mode
      extension  = asset.value.extension
      bytes      = filebase64("${path.module}/branding/${asset.value.file}")
    }
  }
}
