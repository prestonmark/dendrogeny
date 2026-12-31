# The API: one Lambda function behind an API Gateway HTTP API. CloudFront sends /api/* here
# (see the web module), so the browser calls the API on the site's own address.
#
# API Gateway checks the Cognito token on every route except the health check, so the
# function only ever sees signed-in users. The API still checks tree membership and role
# itself on every route (CLAUDE.md).

module "function" {
  source = "../function"

  name                     = "${var.name_prefix}-api"
  description              = "The family tree API"
  source_dir               = "${var.lambda_dist_dir}/api"
  permissions_boundary_arn = var.permissions_boundary_arn
  log_retention_days       = var.log_retention_days
  # CPU rises with memory: 512 MB is about a third of a CPU, too slow to export 10,000 people
  # within the timeout. Requests finish faster, so the cost per request stays about the same.
  memory_size = 1024
  timeout     = 10

  environment_variables = {
    TABLE_NAME           = var.table_name
    TRANSFERS_BUCKET     = var.transfers_bucket_name
    MEDIA_BUCKET         = var.media_bucket_name
    CLEAR_FUNCTION_NAME  = var.clear_function_name
    IMPORT_FUNCTION_NAME = var.import_function_name
    USER_POOL_ID         = var.user_pool_id
    SITE_NAME            = var.site_name
    SITE_URL             = var.site_url
    # The same sender as Cognito's sign-in codes (see the auth module).
    EMAIL_FROM = "${var.site_name} <${var.sender_address}>"
  }
}

# Item reads and writes on the main table and its indexes; no table management or scans.
data "aws_iam_policy_document" "table" {
  statement {
    actions = [
      "dynamodb:BatchGetItem",
      "dynamodb:BatchWriteItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:DeleteItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:UpdateItem",
    ]
    resources = [var.table_arn, "${var.table_arn}/index/*"]
  }
}

resource "aws_iam_role_policy" "table" {
  name   = "main-table"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.table.json
}

# Links are signed with this role's credentials, so the role needs what each link allows.
# Upload links are presigned POSTs, so imports/ needs s3:PutObject only: S3 still enforces
# each link's own key, size and expiry, and the API never reads uploads. Exports are
# written to exports/ and downloaded with presigned GETs. For a merged import (ADR 0014) it signs
# a GET of the proposal, checks the owner's choices against it and saves them, and deletes them
# all when the import is replaced or the tree cleared.
data "aws_iam_policy_document" "transfers" {
  statement {
    sid       = "SignUploads"
    actions   = ["s3:PutObject"]
    resources = ["${var.transfers_bucket_arn}/imports/*"]
  }

  statement {
    sid       = "WriteAndSignExports"
    actions   = ["s3:PutObject", "s3:GetObject"]
    resources = ["${var.transfers_bucket_arn}/exports/*"]
  }

  statement {
    sid       = "ReviewProposals"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${var.transfers_bucket_arn}/proposals/*"]
  }
}

resource "aws_iam_role_policy" "transfers" {
  name   = "transfers-bucket"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.transfers.json
}

# Photos and documents (ADR 0015). It signs upload links to uploads/, checks what arrived, copies
# what it accepts to trees/ and deletes the upload. It signs links to view what's kept, and can't
# delete it: only the history function does.
data "aws_iam_policy_document" "media" {
  statement {
    sid       = "CheckUploads"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${var.media_bucket_arn}/uploads/*"]
  }

  statement {
    sid       = "KeepAndViewFiles"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["${var.media_bucket_arn}/trees/*"]
  }
}

resource "aws_iam_role_policy" "media" {
  name   = "media-bucket"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.media.json
}

# Starts the clear function for a clear job, asynchronously.
data "aws_iam_policy_document" "clear" {
  statement {
    sid       = "StartClears"
    actions   = ["lambda:InvokeFunction"]
    resources = [var.clear_function_arn]
  }
}

resource "aws_iam_role_policy" "clear" {
  name   = "start-clears"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.clear.json
}

# Starts the import function for a clone or a merged import's next step (ADR 0014),
# asynchronously. S3 starts it for uploads.
data "aws_iam_policy_document" "clone" {
  statement {
    sid       = "StartClones"
    actions   = ["lambda:InvokeFunction"]
    resources = [var.import_function_arn]
  }
}

resource "aws_iam_role_policy" "clone" {
  name   = "start-clones"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.clone.json
}

# Accounts in the environment's own user pool (ADR 0012): finding one by user ID or email,
# creating one for an invitation, and deleting one left in no tree. The admin turns sign-in
# off and on (#124), and the API reads an account's groups to refuse doing that, or deleting,
# to an admin. Never the actions that change groups: only the `pnpm admin` script can make
# someone an admin.
data "aws_iam_policy_document" "accounts" {
  statement {
    sid = "ManageAccounts"
    actions = [
      "cognito-idp:AdminCreateUser",
      "cognito-idp:AdminDeleteUser",
      "cognito-idp:AdminDisableUser",
      "cognito-idp:AdminEnableUser",
      "cognito-idp:AdminGetUser",
      "cognito-idp:AdminListGroupsForUser",
      "cognito-idp:AdminUserGlobalSignOut",
      "cognito-idp:ListUsers",
    ]
    resources = [var.user_pool_arn]
  }
}

resource "aws_iam_role_policy" "accounts" {
  name   = "accounts"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.accounts.json
}

# Invitation emails (ADR 0012), from the environment's own SES identity and sender address only.
data "aws_iam_policy_document" "email" {
  statement {
    sid       = "SendInvitations"
    actions   = ["ses:SendEmail"]
    resources = [var.email_identity_arn]

    condition {
      test     = "StringEquals"
      variable = "ses:FromAddress"
      values   = [var.sender_address]
    }
  }
}

resource "aws_iam_role_policy" "email" {
  name   = "send-invitations"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.email.json
}

resource "aws_apigatewayv2_api" "this" {
  name          = "${var.name_prefix}-api"
  description   = "${var.name_prefix} API, served through CloudFront under /api"
  protocol_type = "HTTP"

  # No CORS: the browser reaches the API on the site's own address.
}

resource "aws_cloudwatch_log_group" "access" {
  name              = var.access_log_group_name
  retention_in_days = var.log_retention_days
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.this.id
  name        = "$default"
  auto_deploy = true

  default_route_settings {
    throttling_rate_limit  = var.throttling_rate_limit
    throttling_burst_limit = var.throttling_burst_limit
  }

  # Only what's needed to trace a request: no IP addresses, query strings or user details.
  access_log_settings {
    destination_arn = aws_cloudwatch_log_group.access.arn
    format = jsonencode({
      requestId = "$context.requestId"
      routeKey  = "$context.routeKey"
      status    = "$context.status"
      latencyMs = "$context.responseLatency"
    })
  }
}

resource "aws_apigatewayv2_integration" "function" {
  api_id                 = aws_apigatewayv2_api.this.id
  integration_type       = "AWS_PROXY"
  integration_uri        = module.function.function_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 10000
}

resource "aws_apigatewayv2_authorizer" "cognito" {
  api_id           = aws_apigatewayv2_api.this.id
  name             = "cognito"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  # Cognito access tokens carry the app client in client_id rather than aud; API Gateway
  # checks either against the audience list.
  jwt_configuration {
    issuer   = var.issuer
    audience = var.audience
  }
}

resource "aws_apigatewayv2_route" "health" {
  api_id    = aws_apigatewayv2_api.this.id
  route_key = "GET /api/health"
  target    = "integrations/${aws_apigatewayv2_integration.function.id}"
}

resource "aws_apigatewayv2_route" "signed_in" {
  api_id             = aws_apigatewayv2_api.this.id
  route_key          = "ANY /api/{proxy+}"
  target             = "integrations/${aws_apigatewayv2_integration.function.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.cognito.id
}

resource "aws_lambda_permission" "api_gateway" {
  statement_id  = "AllowApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = module.function.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.this.execution_arn}/*/*"
}
