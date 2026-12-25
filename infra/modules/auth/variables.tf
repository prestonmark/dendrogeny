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
