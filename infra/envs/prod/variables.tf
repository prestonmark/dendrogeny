variable "aws_region" {
  description = "Region for all regional resources (ADR 0007). Certificates use the us_east_1 provider."
  type        = string
  default     = "us-east-2"
}

variable "domain" {
  description = "Registered domain, such as example.com. Comes from the DOMAIN repository variable in GitHub Actions."
  type        = string
}

variable "site_name" {
  description = "Site name shown to people. Comes from the SITE_NAME repository variable in GitHub Actions."
  type        = string
}
