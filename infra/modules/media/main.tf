# The media bucket (ADR 0015): the only copy of a tree's photos and documents, under trees/, and
# what browsers have sent but the API hasn't checked yet, under uploads/. Keys hold only IDs,
# never a title or a file's name. Which files are kept is decided by the main table's file
# items: the history function deletes a file once its item goes.

data "aws_caller_identity" "current" {}

resource "aws_s3_bucket" "this" {
  # Bucket names are global and this repository is public, so the account ID keeps the name
  # from being taken by anyone else.
  bucket = "${var.name_prefix}-media-${data.aws_caller_identity.current.account_id}"

  # Unlike the other buckets, never emptied to delete it: S3 refuses to delete a bucket that
  # holds files or old versions of them, so Terraform can't either.
  force_destroy = false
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

# SSE-S3: encrypted at rest at no extra cost.
resource "aws_s3_bucket_server_side_encryption_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# A deleted file stays as an old version for a while. No function may read or delete old
# versions, so a mistake in the app can't lose a file for good.
resource "aws_s3_bucket_versioning" "this" {
  bucket = aws_s3_bucket.this.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "this" {
  bucket = aws_s3_bucket.this.id

  # Never looked at again if they weren't checked in time. Old versions go as soon as S3
  # allows, as an upload may have been refused for holding a location.
  rule {
    id     = "delete-uploads"
    status = "Enabled"

    filter {
      prefix = "uploads/"
    }

    expiration {
      days = 1
    }

    noncurrent_version_expiration {
      noncurrent_days = 1
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  # Kept files never expire by themselves. 35 days matches the main table's point-in-time
  # recovery, so a restored table's files can be put back too.
  rule {
    id     = "delete-old-versions"
    status = "Enabled"

    filter {
      prefix = "trees/"
    }

    noncurrent_version_expiration {
      noncurrent_days = 35
    }

    # The marker a deletion leaves, once no versions are left behind it.
    expiration {
      expired_object_delete_marker = true
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }

  # S3 takes rules for old versions only once the bucket keeps them.
  depends_on = [aws_s3_bucket_versioning.this]
}

# Only the site itself may upload from a browser or read files in one, with links the API signs.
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
