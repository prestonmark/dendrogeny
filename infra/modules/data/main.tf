# The single table holding trees, people, families, sources and memberships (ADR 0002).
#
# prevent_destroy can't depend on a variable, so the table is declared twice and exactly
# one copy exists: the protected copy when deletion_protection is on (prod), otherwise
# the plain one (dev). Don't switch an existing table between them; Terraform would
# replace it.

locals {
  table_name = "${var.name_prefix}-main"
}

resource "aws_dynamodb_table" "protected" {
  count = var.deletion_protection ? 1 : 0

  name                        = local.table_name
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "PK"
  range_key                   = "SK"
  deletion_protection_enabled = true

  # The history function reads every change from the stream (ADR 0014). Turning it on or off
  # changes the table in place.
  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  attribute {
    name = "GSI1PK"
    type = "S"
  }

  attribute {
    name = "GSI1SK"
    type = "S"
  }

  # Finds the trees a user belongs to; generic names so other lookups can share it.
  global_secondary_index {
    name            = "GSI1"
    projection_type = "ALL"

    key_schema {
      attribute_name = "GSI1PK"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "GSI1SK"
      key_type       = "RANGE"
    }
  }

  # Short-lived items, such as import jobs, carry an expiry time in seconds.
  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  # Without server_side_encryption, DynamoDB encrypts with an AWS-owned key at no cost.

  tags = {
    Name = local.table_name
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_dynamodb_table" "unprotected" {
  count = var.deletion_protection ? 0 : 1

  name                        = local.table_name
  billing_mode                = "PAY_PER_REQUEST"
  hash_key                    = "PK"
  range_key                   = "SK"
  deletion_protection_enabled = false

  stream_enabled   = true
  stream_view_type = "NEW_AND_OLD_IMAGES"

  attribute {
    name = "PK"
    type = "S"
  }

  attribute {
    name = "SK"
    type = "S"
  }

  attribute {
    name = "GSI1PK"
    type = "S"
  }

  attribute {
    name = "GSI1SK"
    type = "S"
  }

  global_secondary_index {
    name            = "GSI1"
    projection_type = "ALL"

    key_schema {
      attribute_name = "GSI1PK"
      key_type       = "HASH"
    }

    key_schema {
      attribute_name = "GSI1SK"
      key_type       = "RANGE"
    }
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  point_in_time_recovery {
    enabled = true
  }

  tags = {
    Name = local.table_name
  }
}

# Only name and ARN: referencing whole table objects pulls in deprecated index attributes.
locals {
  table_name_out = one(concat(aws_dynamodb_table.protected[*].name, aws_dynamodb_table.unprotected[*].name))
  table_arn      = one(concat(aws_dynamodb_table.protected[*].arn, aws_dynamodb_table.unprotected[*].arn))
  stream_arn     = one(concat(aws_dynamodb_table.protected[*].stream_arn, aws_dynamodb_table.unprotected[*].stream_arn))
}
