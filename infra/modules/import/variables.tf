variable "name_prefix" {
  description = "Resource name prefix, <project>-<env>."
  type        = string
}

variable "lambda_dist_dir" {
  description = "Folder holding the built functions (apps/api/dist). Run pnpm build first."
  type        = string
}

variable "permissions_boundary_arn" {
  description = "The environment's permissions boundary, required on every application role."
  type        = string
}

variable "log_retention_days" {
  description = "How long CloudWatch keeps the function's logs."
  type        = number
}

variable "table_name" {
  description = "Main DynamoDB table the import writes to."
  type        = string
}

variable "table_arn" {
  description = "ARN of the main table."
  type        = string
}

variable "transfers_bucket_name" {
  description = "Bucket that uploads arrive in, under imports/."
  type        = string
}

variable "transfers_bucket_arn" {
  description = "ARN of the transfers bucket."
  type        = string
}

variable "media_bucket_name" {
  description = "Name of the media bucket, holding photos and documents."
  type        = string
}

variable "media_bucket_arn" {
  description = "ARN of the media bucket."
  type        = string
}
