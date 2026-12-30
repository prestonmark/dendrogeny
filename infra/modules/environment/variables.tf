variable "project" {
  description = "Short name used as a prefix for every resource. Must match the bootstrap stack."
  type        = string
  default     = "dendrogeny"
}

variable "environment" {
  description = "Environment name: dev or prod."
  type        = string

  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "Use dev or prod."
  }
}

variable "domain" {
  description = "Registered domain, such as example.com. Prod uses it directly; dev uses dev.<domain>."
  type        = string

  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,}$", var.domain))
    error_message = "Use a lowercase domain name without a scheme or trailing dot, such as example.com."
  }
}

variable "deletion_protection" {
  description = "Protect stateful resources (the table, later the user pool) from deletion. On in prod."
  type        = bool
}

variable "site_name" {
  description = "Site name shown to people, such as the sender name on sign-in emails."
  type        = string
}

variable "contact_email" {
  description = "Address the privacy policy gives for questions and removal requests."
  type        = string

  validation {
    condition     = can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.contact_email))
    error_message = "Use an email address."
  }
}

variable "creator_name" {
  description = "Who built the site, named on the public About page (#179)."
  type        = string

  validation {
    condition     = length(trimspace(var.creator_name)) > 0 && length(var.creator_name) <= 80 && trimspace(var.creator_name) == var.creator_name
    error_message = "Use a name of 1 to 80 characters, without spaces at either end. Set the CREATOR_NAME repository variable in GitHub."
  }
}

variable "google_client_id" {
  description = "This environment's Google OAuth client ID."
  type        = string
}

variable "google_client_secret" {
  description = "This environment's Google OAuth client secret."
  type        = string
  sensitive   = true
}
