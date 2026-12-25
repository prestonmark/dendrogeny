variable "name_prefix" {
  description = "Resource name prefix, <project>-<env>."
  type        = string
}

variable "site_name" {
  description = "Name shown as the sender of sign-in emails, such as \"Our Family Tree\"."
  type        = string
}

variable "site_address" {
  description = "Host name of the web app, for the sign-in callback and sign-out URLs."
  type        = string
}

variable "site_record_id" {
  description = "ID of the site address's DNS record. The sign-in domain is created after it."
  type        = string
}

variable "auth_address" {
  description = "Host name of the managed sign-in pages, also the passkey relying party."
  type        = string
}

variable "certificate_arn" {
  description = "Issued ACM certificate in us-east-1 covering auth_address."
  type        = string
}

variable "zone_id" {
  description = "Cloudflare zone for the sign-in pages' DNS record."
  type        = string
}

variable "email_identity_arn" {
  description = "SES identity that sign-in emails are sent through."
  type        = string
}

variable "sender_address" {
  description = "Address sign-in emails come from, on the SES identity's domain."
  type        = string
}

variable "allow_localhost" {
  description = "Also allow the local development server as a callback (dev only)."
  type        = bool
}

variable "deletion_protection" {
  description = "Protect the user pool from deletion (prod)."
  type        = bool
}

variable "google_client_id" {
  description = "This environment's Google OAuth client ID."
  type        = string
}

variable "google_client_secret" {
  description = "This environment's Google OAuth client secret. Kept in Terraform state, never printed."
  type        = string
  sensitive   = true
}

variable "lambda_dist_dir" {
  description = "Folder holding the built Lambda functions (apps/api/dist)."
  type        = string
}

variable "permissions_boundary_arn" {
  description = "The environment's permissions boundary, for the trigger's role."
  type        = string
}

variable "log_retention_days" {
  description = "How long the trigger's logs are kept."
  type        = number
}
