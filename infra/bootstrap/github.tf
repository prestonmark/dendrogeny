# Lets GitHub Actions deploy each environment with short-lived credentials (OIDC, no stored keys).
#
# Guard rails:
# - A deploy role can only be assumed by a workflow job running in the matching GitHub
#   environment of the configured repository. Protect those environments in GitHub so only
#   the main branch can use them; pull requests from forks never get AWS access.
# - Resources an environment owns are named "<project>-<env>-*" and the role is limited to those
#   names where AWS supports name-based permissions. Services that only use generated IDs
#   (CloudFront, API Gateway, Cognito, SES, ACM, Route 53, CloudWatch) are granted account-wide.
#   Dev and prod share one account, so that part is an accepted risk; see docs/adr/0004.
# - Any IAM role a deploy role creates must carry that environment's permissions boundary,
#   which caps what the app's Lambda functions can ever do and rules out IAM changes.
# - Deploy roles are named "<project>-github-deploy-<env>", outside the names they can manage,
#   so they cannot change their own permissions.

locals {
  github_oidc_subject_prefix = coalesce(var.github_oidc_subject_prefix, "repo:${var.github_repository}")
  github_oidc_url            = "https://token.actions.githubusercontent.com"
  github_oidc_provider_arn   = var.create_github_oidc_provider ? aws_iam_openid_connect_provider.github[0].arn : data.aws_iam_openid_connect_provider.github[0].arn

  arn_prefix = {
    dynamodb = "arn:${local.partition}:dynamodb:${var.aws_region}:${local.account_id}"
    iam      = "arn:${local.partition}:iam::${local.account_id}"
    lambda   = "arn:${local.partition}:lambda:${var.aws_region}:${local.account_id}"
    logs     = "arn:${local.partition}:logs:${var.aws_region}:${local.account_id}"
    s3       = "arn:${local.partition}:s3:::"
    sns      = "arn:${local.partition}:sns:${var.aws_region}:${local.account_id}"
    sqs      = "arn:${local.partition}:sqs:${var.aws_region}:${local.account_id}"
    ssm      = "arn:${local.partition}:ssm:${var.aws_region}:${local.account_id}"
    cognito  = "arn:${local.partition}:cognito-idp:${var.aws_region}:${local.account_id}"
  }

  # Name prefix of everything an environment owns, e.g. "dendrogeny-dev".
  env_prefix = { for env in var.environments : env => "${var.project}-${env}" }
}

resource "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 1 : 0

  url            = local.github_oidc_url
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_openid_connect_provider" "github" {
  count = var.create_github_oidc_provider ? 0 : 1

  url = local.github_oidc_url
}

# ---------------------------------------------------------------------------
# Permissions boundary for the app's own roles (Lambda execution roles).
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "workload_boundary" {
  for_each = local.env_prefix

  statement {
    sid     = "Logs"
    actions = ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"]
    resources = [
      "${local.arn_prefix.logs}:log-group:/aws/lambda/${each.value}-*",
      "${local.arn_prefix.logs}:log-group:/aws/lambda/${each.value}-*:*",
    ]
  }

  statement {
    sid = "DynamoDbData"
    actions = [
      "dynamodb:BatchGetItem",
      "dynamodb:BatchWriteItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:DeleteItem",
      "dynamodb:DescribeTable",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:Scan",
      "dynamodb:TransactGetItems",
      "dynamodb:TransactWriteItems",
      "dynamodb:UpdateItem",
    ]
    resources = [
      "${local.arn_prefix.dynamodb}:table/${each.value}-*",
      "${local.arn_prefix.dynamodb}:table/${each.value}-*/index/*",
    ]
  }

  # The history function reads the main table's stream (ADR 0014). ListStreams takes no resource
  # and reveals only stream names.
  statement {
    sid       = "ReadOwnTableStreams"
    actions   = ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator"]
    resources = ["${local.arn_prefix.dynamodb}:table/${each.value}-*/stream/*"]
  }

  statement {
    sid       = "ListStreams"
    actions   = ["dynamodb:ListStreams"]
    resources = ["*"]
  }

  statement {
    sid       = "S3Objects"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket"]
    resources = ["${local.arn_prefix.s3}${each.value}-*", "${local.arn_prefix.s3}${each.value}-*/*"]
  }

  statement {
    sid       = "SendEmail"
    actions   = ["ses:SendEmail", "ses:SendRawEmail"]
    resources = ["*"]
  }

  statement {
    sid = "ManageInvitedUsers"
    actions = [
      "cognito-idp:Admin*",
      "cognito-idp:DescribeUserPool",
      "cognito-idp:ListUsers",
    ]
    resources = ["${local.arn_prefix.cognito}:userpool/*"]
  }

  statement {
    sid       = "ReadConfig"
    actions   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
    resources = ["${local.arn_prefix.ssm}:parameter/${var.project}/${each.key}/*"]
  }

  statement {
    sid = "Queues"
    actions = [
      "sqs:ChangeMessageVisibility",
      "sqs:DeleteMessage",
      "sqs:GetQueueAttributes",
      "sqs:ReceiveMessage",
      "sqs:SendMessage",
      "sns:Publish",
    ]
    resources = ["${local.arn_prefix.sqs}:${each.value}-*", "${local.arn_prefix.sns}:${each.value}-*"]
  }

  # The API starts background functions, such as the clear function, asynchronously. Each
  # role's own policy names the functions it may invoke.
  statement {
    sid       = "InvokeOwnFunctions"
    actions   = ["lambda:InvokeFunction"]
    resources = ["${local.arn_prefix.lambda}:function:${each.value}-*"]
  }

  statement {
    sid       = "Tracing"
    actions   = ["xray:PutTraceSegments", "xray:PutTelemetryRecords"]
    resources = ["*"]
  }
}

resource "aws_iam_policy" "workload_boundary" {
  for_each = local.env_prefix

  name        = "${var.project}-boundary-${each.key}"
  description = "Upper limit on what ${each.key} application roles can do."
  policy      = data.aws_iam_policy_document.workload_boundary[each.key].json
}

# ---------------------------------------------------------------------------
# Deploy roles assumed by GitHub Actions.
# ---------------------------------------------------------------------------

data "aws_iam_policy_document" "deploy_trust" {
  for_each = local.env_prefix

  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]

    principals {
      type        = "Federated"
      identifiers = [local.github_oidc_provider_arn]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["${local.github_oidc_subject_prefix}:environment:${each.key}"]
    }
  }
}

data "aws_iam_policy_document" "deploy" {
  for_each = local.env_prefix

  statement {
    sid       = "TerraformStateList"
    actions   = ["s3:ListBucket"]
    resources = [aws_s3_bucket.state.arn]
  }

  statement {
    sid       = "TerraformState"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${aws_s3_bucket.state.arn}/${each.key}/*"]
  }

  statement {
    sid = "EnvironmentNamedResources"
    actions = [
      "dynamodb:*",
      "lambda:*",
      "logs:*",
      "s3:*",
      "sns:*",
      "sqs:*",
      "ssm:*",
    ]
    resources = [
      "${local.arn_prefix.dynamodb}:table/${each.value}-*",
      "${local.arn_prefix.dynamodb}:table/${each.value}-*/*",
      "${local.arn_prefix.lambda}:function:${each.value}-*",
      "${local.arn_prefix.logs}:log-group:/aws/lambda/${each.value}-*",
      "${local.arn_prefix.logs}:log-group:/aws/lambda/${each.value}-*:*",
      "${local.arn_prefix.logs}:log-group:/${var.project}/${each.key}/*",
      "${local.arn_prefix.logs}:log-group:/${var.project}/${each.key}/*:*",
      "${local.arn_prefix.s3}${each.value}-*",
      "${local.arn_prefix.s3}${each.value}-*/*",
      "${local.arn_prefix.sns}:${each.value}-*",
      "${local.arn_prefix.sqs}:${each.value}-*",
      "${local.arn_prefix.ssm}:parameter/${var.project}/${each.key}/*",
    ]
  }

  # Connects the environment's own functions to streams and queues (ADR 0014). Event source
  # mappings have generated IDs, so access goes by the function each one invokes.
  statement {
    sid = "OwnEventSourceMappings"
    actions = [
      "lambda:CreateEventSourceMapping",
      "lambda:DeleteEventSourceMapping",
      "lambda:GetEventSourceMapping",
      "lambda:UpdateEventSourceMapping",
    ]
    resources = ["*"]

    condition {
      test     = "ArnLike"
      variable = "lambda:FunctionArn"
      values   = ["${local.arn_prefix.lambda}:function:${each.value}-*"]
    }
  }

  # Tags and listing of event source mappings, which can't be limited by function.
  statement {
    sid = "EventSourceMappingTags"
    actions = [
      "lambda:ListEventSourceMappings",
      "lambda:ListTags",
      "lambda:TagResource",
      "lambda:UntagResource",
    ]
    resources = ["*"]
  }

  statement {
    sid = "ServicesWithGeneratedIds"
    actions = [
      "acm:*",
      "apigateway:*",
      "cloudfront:*",
      "cloudwatch:*",
      "cognito-idp:*",
      "route53:*",
      "ses:*",
    ]
    resources = ["*"]
  }

  statement {
    sid = "AccountWideReadOnly"
    actions = [
      "dynamodb:DescribeLimits",
      "dynamodb:ListTables",
      "iam:GetPolicy",
      "iam:GetPolicyVersion",
      "iam:ListPolicyVersions",
      "lambda:GetAccountSettings",
      "lambda:ListFunctions",
      "logs:DescribeLogGroups",
      "s3:ListAllMyBuckets",
      "sns:ListTopics",
      "sqs:ListQueues",
      "ssm:DescribeParameters",
      "tag:GetResources",
    ]
    resources = ["*"]
  }

  # API Gateway writes HTTP API access logs through CloudWatch Logs log delivery, which the
  # caller sets up when it configures a stage. These actions don't support resource ARNs.
  statement {
    sid = "ApiAccessLogDelivery"
    actions = [
      "logs:CreateLogDelivery",
      "logs:DeleteLogDelivery",
      "logs:DescribeResourcePolicies",
      "logs:GetLogDelivery",
      "logs:ListLogDeliveries",
      "logs:PutResourcePolicy",
      "logs:UpdateLogDelivery",
    ]
    resources = ["*"]
  }

  statement {
    sid       = "CreateRolesOnlyWithBoundary"
    actions   = ["iam:CreateRole", "iam:PutRolePermissionsBoundary"]
    resources = ["${local.arn_prefix.iam}:role/${each.value}-*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PermissionsBoundary"
      values   = [aws_iam_policy.workload_boundary[each.key].arn]
    }
  }

  statement {
    sid = "ManageEnvironmentRoles"
    actions = [
      "iam:AttachRolePolicy",
      "iam:DeleteRole",
      "iam:DeleteRolePolicy",
      "iam:DetachRolePolicy",
      "iam:GetRole",
      "iam:GetRolePolicy",
      "iam:ListAttachedRolePolicies",
      "iam:ListInstanceProfilesForRole",
      "iam:ListRolePolicies",
      "iam:ListRoleTags",
      "iam:PutRolePolicy",
      "iam:TagRole",
      "iam:UntagRole",
      "iam:UpdateAssumeRolePolicy",
      "iam:UpdateRole",
      "iam:UpdateRoleDescription",
    ]
    resources = ["${local.arn_prefix.iam}:role/${each.value}-*"]
  }

  statement {
    sid       = "PassEnvironmentRolesToServices"
    actions   = ["iam:PassRole"]
    resources = ["${local.arn_prefix.iam}:role/${each.value}-*"]

    condition {
      test     = "StringEquals"
      variable = "iam:PassedToService"
      values   = ["lambda.amazonaws.com", "cognito-idp.amazonaws.com", "apigateway.amazonaws.com"]
    }
  }

  statement {
    sid       = "NeverRemoveBoundaries"
    effect    = "Deny"
    actions   = ["iam:DeleteRolePermissionsBoundary"]
    resources = ["*"]
  }

  statement {
    sid    = "NeverChangeBoundaries"
    effect = "Deny"
    actions = [
      "iam:CreatePolicyVersion",
      "iam:DeletePolicy",
      "iam:DeletePolicyVersion",
      "iam:SetDefaultPolicyVersion",
    ]
    resources = [for policy in aws_iam_policy.workload_boundary : policy.arn]
  }
}

resource "aws_iam_role" "deploy" {
  for_each = local.env_prefix

  name                 = "${var.project}-github-deploy-${each.key}"
  description          = "Assumed by GitHub Actions to deploy the ${each.key} environment."
  assume_role_policy   = data.aws_iam_policy_document.deploy_trust[each.key].json
  max_session_duration = 3600
}

resource "aws_iam_role_policy" "deploy" {
  for_each = local.env_prefix

  name   = "deploy"
  role   = aws_iam_role.deploy[each.key].id
  policy = data.aws_iam_policy_document.deploy[each.key].json
}
