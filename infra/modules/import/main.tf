# The import function (ADR 0009): S3 invokes it when a file arrives under imports/ in the
# transfers bucket. It reads the file, writes the tree's records and finishes the job. Its
# own role carries the environment's permissions boundary.
#
# It also runs clones (ADR 0014): the API invokes it asynchronously with a clone's tree and job
# IDs, and it copies one tree's records into another. And it merges a file into a tree with data
# (ADR 0014): it matches the upload with the tree, and the API invokes it again to apply the
# matches the owner accepted, or to match once more.

data "aws_caller_identity" "current" {}

module "function" {
  source = "../function"

  name                     = "${var.name_prefix}-import"
  description              = "Imports uploaded GEDCOM files into trees, and clones trees"
  source_dir               = "${var.lambda_dist_dir}/import"
  permissions_boundary_arn = var.permissions_boundary_arn
  log_retention_days       = var.log_retention_days
  # A 20 MB file is parsed in memory; CPU scales with memory too.
  memory_size = 1024
  # IMPORT_TIMEOUT_SECONDS in apps/api/src/imports/state.ts must match: the API reports a run
  # past it as timed out, and the tree's mark lapses then. Clones have the same limit.
  timeout = 300

  environment_variables = {
    TABLE_NAME       = var.table_name
    TRANSFERS_BUCKET = var.transfers_bucket_name
    MEDIA_BUCKET     = var.media_bucket_name
  }
}

# Item reads and writes on the main table; no table management or scans.
data "aws_iam_policy_document" "table" {
  statement {
    actions = [
      "dynamodb:BatchWriteItem",
      "dynamodb:ConditionCheckItem",
      "dynamodb:DeleteItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
      "dynamodb:UpdateItem",
    ]
    resources = [var.table_arn]
  }
}

resource "aws_iam_role_policy" "table" {
  name   = "main-table"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.table.json
}

# Reads each upload and deletes it when done. A merged import also keeps the file and what it
# proposes under proposals/ until its owner has reviewed it. Nothing in exports/.
data "aws_iam_policy_document" "uploads" {
  statement {
    sid       = "ReadUploads"
    actions   = ["s3:GetObject", "s3:DeleteObject"]
    resources = ["${var.transfers_bucket_arn}/imports/*"]
  }

  statement {
    sid       = "KeepProposals"
    actions   = ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
    resources = ["${var.transfers_bucket_arn}/proposals/*"]
  }
}

resource "aws_iam_role_policy" "uploads" {
  name   = "transfers-imports"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.uploads.json
}

# Copies a tree's photos and documents to its clone (ADR 0015), inside the media bucket.
data "aws_iam_policy_document" "media" {
  statement {
    sid       = "CopyFiles"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["${var.media_bucket_arn}/trees/*"]
  }
}

resource "aws_iam_role_policy" "media" {
  name   = "media-bucket"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.media.json
}

resource "aws_lambda_permission" "s3" {
  statement_id   = "AllowTransfersBucket"
  action         = "lambda:InvokeFunction"
  function_name  = module.function.function_name
  principal      = "s3.amazonaws.com"
  source_arn     = var.transfers_bucket_arn
  source_account = data.aws_caller_identity.current.account_id
}

# S3 sends each event at least once and Lambda retries a failed one; the function starts a
# job only once, so repeats do nothing. A bucket has one notification configuration: add
# any other events here.
resource "aws_s3_bucket_notification" "imports" {
  bucket = var.transfers_bucket_name

  lambda_function {
    lambda_function_arn = module.function.function_arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "imports/"
  }

  depends_on = [aws_lambda_permission.s3]
}
