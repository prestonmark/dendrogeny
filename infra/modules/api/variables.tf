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
  description = "How long CloudWatch keeps the function's and the access logs."
  type        = number
}

variable "access_log_group_name" {
  description = "Log group for API Gateway access logs, /<project>/<env>/api-access."
  type        = string
}

variable "table_name" {
  description = "Main DynamoDB table the API reads and writes."
  type        = string
}

variable "table_arn" {
  description = "ARN of the main table. The API may also query its indexes."
  type        = string
}

variable "transfers_bucket_name" {
  description = "Bucket the API signs upload links for."
  type        = string
}

variable "transfers_bucket_arn" {
  description = "ARN of the transfers bucket."
  type        = string
}

variable "clear_function_name" {
  description = "Name of the clear function, which the API invokes for each clear job."
  type        = string
}

variable "clear_function_arn" {
  description = "ARN of the clear function."
  type        = string
}

variable "import_function_name" {
  description = "Name of the import function, which the API invokes for each clone."
  type        = string
}

variable "import_function_arn" {
  description = "ARN of the import function."
  type        = string
}

variable "user_pool_id" {
  description = "The environment's Cognito user pool, whose accounts the API finds, creates and deletes."
  type        = string
}

variable "user_pool_arn" {
  description = "ARN of that user pool, for the API's permissions."
  type        = string
}

variable "issuer" {
  description = "Cognito token issuer the JWT authorizer trusts."
  type        = string
}

variable "audience" {
  description = "App client IDs whose tokens the API accepts."
  type        = list(string)
}

variable "throttling_rate_limit" {
  description = "Steady requests a second across the API. Enough for a family; limits runaway cost."
  type        = number
  default     = 20
}

variable "throttling_burst_limit" {
  description = "Requests allowed at once above the steady rate."
  type        = number
  default     = 50
}

variable "site_name" {
  description = "Site name shown to people, such as the sender name on invitation emails."
  type        = string
}

variable "site_url" {
  description = "The site's address, such as https://example.com, that invitation emails link to."
  type        = string
}

variable "email_identity_arn" {
  description = "ARN of the environment's SES identity, which invitation emails are sent from."
  type        = string
}

variable "sender_address" {
  description = "Address that invitation emails are sent from, at that identity."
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
