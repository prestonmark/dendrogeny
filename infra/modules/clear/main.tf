# The clear function (ADR 0009): the API invokes it asynchronously with a clear job's tree and
# job IDs. It deletes the tree's records in batches, then finishes the job. It reaches only
# the main table; its own role carries the environment's permissions boundary.

module "function" {
  source = "../function"

  name                     = "${var.name_prefix}-clear"
  description              = "Clears a tree's records in the background"
  source_dir               = "${var.lambda_dist_dir}/clear"
  permissions_boundary_arn = var.permissions_boundary_arn
  log_retention_days       = var.log_retention_days
  # Deleting waits on DynamoDB, not the CPU.
  memory_size = 512
  # CLEAR_TIMEOUT_SECONDS in apps/api/src/clear/state.ts must match: the API reports a run past
  # it as timed out, and the tree's mark lapses then.
  timeout = 300

  environment_variables = {
    TABLE_NAME = var.table_name
  }
}

# Lambda retries a failed run twice. A run that arrives after the job's timeout does nothing,
# so don't keep events longer than that.
resource "aws_lambda_function_event_invoke_config" "this" {
  function_name                = module.function.function_name
  maximum_event_age_in_seconds = 300
  maximum_retry_attempts       = 2
}

# Reads jobs, lists and deletes the tree's items, and finishes the job in a transaction, which
# also adds the clear's history entry (#209). A deletion's transaction deletes the tree's META
# and members (#109). No table management or scans.
data "aws_iam_policy_document" "table" {
  statement {
    actions = [
      "dynamodb:BatchWriteItem",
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
