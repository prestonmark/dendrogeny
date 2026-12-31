# The history function (ADR 0014, #196): reads the main table's stream and saves each changed
# person, family, source, photo and document as it was before and after, under the history entry
# that changed it. It also deletes a photo's or document's files once its file item goes (ADR 0015).
# Its own role carries the environment's permissions boundary.

module "function" {
  source = "../function"

  name                     = "${var.name_prefix}-history"
  description              = "Saves copies of changed records for the tree history"
  source_dir               = "${var.lambda_dist_dir}/history"
  permissions_boundary_arn = var.permissions_boundary_arn
  log_retention_days       = var.log_retention_days
  # Compressing copies needs a little CPU; saving them waits on DynamoDB.
  memory_size = 256
  timeout     = 60

  environment_variables = {
    TABLE_NAME   = var.table_name
    MEDIA_BUCKET = var.media_bucket_name
  }
}

# Batches that still fail after their retries and splits, kept long enough to look into. The
# queue holds where each failed batch was in the stream, never the records themselves.
resource "aws_sqs_queue" "failures" {
  name                      = "${var.name_prefix}-history-failures"
  message_retention_seconds = 1209600 # 14 days, the most SQS keeps.
  sqs_managed_sse_enabled   = true
}

locals {
  # People, families, sources, and photos and documents only: never members, jobs, the tree's
  # META or the history.
  record_keys = {
    SK = {
      S = [
        { prefix = "PERSON#" }, { prefix = "FAMILY#" }, { prefix = "SOURCE#" }, { prefix = "MEDIA#" }
      ]
    }
  }
}

resource "aws_lambda_event_source_mapping" "stream" {
  function_name     = module.function.function_arn
  event_source_arn  = var.stream_arn
  starting_position = "LATEST"
  batch_size        = 100
  # Edits come one request at a time; a short wait gathers a cascade's records in one batch.
  maximum_batching_window_in_seconds = 1

  # A failing batch is retried from the first record that failed, and split in half to find
  # a bad record. What still fails goes to the queue. Saving is idempotent, so retries are safe.
  function_response_types        = ["ReportBatchItemFailures"]
  bisect_batch_on_function_error = true
  maximum_retry_attempts         = 5
  maximum_record_age_in_seconds  = -1

  destination_config {
    on_failure {
      destination_arn = aws_sqs_queue.failures.arn
    }
  }

  # Lambda drops other records before invoking the function, at no charge: imports' writes,
  # which carry no entry ID, and every other kind of item. Every deletion
  # comes through, as a deletion can't carry an entry ID.
  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName = ["INSERT", "MODIFY"]
        dynamodb = {
          Keys     = local.record_keys
          NewImage = { changeId = { S = [{ exists = true }] } }
        }
      })
    }

    filter {
      pattern = jsonencode({
        eventName = ["REMOVE"]
        dynamodb  = { Keys = local.record_keys }
      })
    }

    # A file whose item has gone, whatever deleted it: the table's own expiry, a clear or a
    # tree's deletion (ADR 0015).
    filter {
      pattern = jsonencode({
        eventName = ["REMOVE"]
        dynamodb  = { Keys = { SK = { S = [{ prefix = "FILE#" }] } } }
      })
    }
  }

  depends_on = [aws_iam_role_policy.stream, aws_iam_role_policy.failures]
}

# Reads the stream. ListStreams takes no resource.
data "aws_iam_policy_document" "stream" {
  statement {
    actions   = ["dynamodb:DescribeStream", "dynamodb:GetRecords", "dynamodb:GetShardIterator"]
    resources = [var.stream_arn]
  }

  statement {
    actions   = ["dynamodb:ListStreams"]
    resources = ["*"]
  }
}

resource "aws_iam_role_policy" "stream" {
  name   = "main-table-stream"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.stream.json
}

# Finds a deletion's entry, and saves copies in a transaction that checks the entry exists. No
# deletes, updates or scans.
data "aws_iam_policy_document" "table" {
  statement {
    actions = [
      "dynamodb:ConditionCheckItem",
      "dynamodb:GetItem",
      "dynamodb:PutItem",
      "dynamodb:Query",
    ]
    resources = [var.table_arn]
  }
}

resource "aws_iam_role_policy" "table" {
  name   = "main-table"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.table.json
}

# Deletes a photo's or document's files when its file item goes from the table (ADR 0015). It
# never reads them, and S3 keeps what it deletes for 35 days.
data "aws_iam_policy_document" "media" {
  statement {
    sid       = "DeleteFiles"
    actions   = ["s3:DeleteObject"]
    resources = ["${var.media_bucket_arn}/trees/*"]
  }
}

resource "aws_iam_role_policy" "media" {
  name   = "media-bucket"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.media.json
}

data "aws_iam_policy_document" "failures" {
  statement {
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.failures.arn]
  }
}

resource "aws_iam_role_policy" "failures" {
  name   = "failure-queue"
  role   = module.function.role_name
  policy = data.aws_iam_policy_document.failures.json
}
