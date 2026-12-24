variable "aws_region" {
  description = "Region for all resources. CloudFront and Cognito custom domains need certificates here."
  type        = string
  default     = "us-east-1"
}

variable "domain" {
  description = "Registered domain, such as example.com. Comes from the DOMAIN repository variable in GitHub Actions."
  type        = string
}
