variable "aws_region" {
  description = "Region for the state bucket and all regional project resources (ADR 0007)."
  type        = string
  default     = "us-east-2"
}

variable "project" {
  description = "Short name used as a prefix for every resource."
  type        = string
  default     = "dendrogeny"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,20}$", var.project))
    error_message = "Use 3-21 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "environments" {
  description = "Deployment environments. Each gets its own deploy role, permissions boundary and state prefix."
  type        = set(string)
  default     = ["dev", "prod"]
}

variable "github_repository" {
  description = "GitHub repository allowed to deploy, as owner/name."
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$", var.github_repository))
    error_message = "Use the form owner/name."
  }
}

variable "github_oidc_subject_prefix" {
  description = <<-EOT
    Start of the OIDC sub claim GitHub sends for this repository, before ":environment:<env>".
    Repositories using GitHub's immutable subject format send
    "repo:<owner>@<owner ID>/<name>@<repository ID>", which survives renames and can't be
    claimed by a recreated repository. Find it with
    `gh api repos/<owner>/<name>/actions/oidc/customization/sub` (sub_claim_prefix).
    Leave unset for the older "repo:<owner>/<name>" format.
  EOT
  type        = string
  default     = null

  validation {
    condition     = var.github_oidc_subject_prefix == null || can(regex("^repo:[^:]+$", var.github_oidc_subject_prefix))
    error_message = "Use the sub_claim_prefix value, which starts with repo: and has no other colon."
  }
}

variable "create_github_oidc_provider" {
  description = "Set to false if this AWS account already has the GitHub Actions OIDC provider."
  type        = bool
  default     = true
}

variable "budget_alert_email" {
  description = "Email address that receives budget alerts."
  type        = string
  sensitive   = true
}

variable "budget_warning_usd" {
  description = "Monthly spend that triggers an early warning."
  type        = number
  default     = 5
}

variable "budget_limit_usd" {
  description = "Monthly budget. Alerts fire when actual or forecast spend reaches it."
  type        = number
  default     = 10
}
