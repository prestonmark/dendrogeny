# The transfers bucket (ADR 0009): GEDCOM uploads for import under imports/, exports under
# exports/ (#64), and what a merged import keeps while its owner reviews it under proposals/
# (ADR 0014, #202). The browser uploads straight here with a presigned POST from the
# API, so files never pass through API Gateway. Everything in it is a short-lived copy, and
# object keys hold only IDs, never a file's name.

data "aws_caller_identity" "current" {}

resource "aws_s3_bucket" "this" {
  # Bucket names are global and this repository is public, so the account ID keeps the name
  # from being taken by anyone else.
  bucket = "${var.name_prefix}-transfers-${data.aws_caller_identity.current.account_id}"

  # Only copies that expire within a week live here.
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "this" {
  bucket = aws_s3_bucket.this.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# SSE-S3: encrypted at rest at no extra cost. No versioning, so a deleted file is gone.
resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# The import function deletes each upload when it finishes, and what a merged import kept once
# it's applied or replaced; these catch anything left. Every prefix needs a rule of its own: S3
# applies the shortest of those that match, so one for the whole bucket would also delete
# proposals after a day. PROPOSAL_DAYS in apps/api/src/imports/state.ts must match the week.
resource "aws_s3_bucket_lifecycle_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  dynamic "rule" {
    for_each = {
      imports   = 1
      exports   = 1
      proposals = 7
    }

    content {
      id     = "delete-${rule.key}"
      status = "Enabled"

      filter {
        prefix = "${rule.key}/"
      }

      expiration {
        days = rule.value
      }

      abort_incomplete_multipart_upload {
        days_after_initiation = 1
      }
    }
  }
}

# Only the site itself may upload from a browser, or read a merged import's proposal (ADR
# 0014), with links the API signs. Downloads of exports are links that browsers follow without
# CORS.
resource "aws_s3_bucket_cors_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  cors_rule {
    allowed_methods = ["GET", "POST"]
    allowed_origins = ["https://${var.site_address}"]
    max_age_seconds = 3600
  }
}

data "aws_iam_policy_document" "this" {
  statement {
    sid       = "DenyInsecureTransport"
    effect    = "Deny"
    actions   = ["s3:*"]
    resources = [aws_s3_bucket.this.arn, "${aws_s3_bucket.this.arn}/*"]

    principals {
      type        = "*"
      identifiers = ["*"]
    }

    condition {
      test     = "Bool"
      variable = "aws:SecureTransport"
      values   = ["false"]
    }
  }
}

resource "aws_s3_bucket_policy" "this" {
  bucket = aws_s3_bucket.this.id
  policy = data.aws_iam_policy_document.this.json

  depends_on = [aws_s3_bucket_public_access_block.this]
}
