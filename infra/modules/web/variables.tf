variable "name_prefix" {
  description = "Resource name prefix, <project>-<env>."
  type        = string
}

variable "site_address" {
  description = "Host name the site is served on."
  type        = string
}

variable "auth_address" {
  description = "Host name of the Cognito sign-in pages, allowed by the content security policy."
  type        = string
}

variable "certificate_arn" {
  description = "Issued ACM certificate in us-east-1 covering site_address."
  type        = string
}

variable "api_domain_name" {
  description = "Host name of the API Gateway endpoint that serves /api/*."
  type        = string
}

variable "upload_origin" {
  description = "Address of the transfers bucket, where the browser posts uploads, allowed by the CSP."
  type        = string
}

variable "media_origin" {
  description = "Address of the media bucket, where the browser posts and reads photos and documents, allowed by the CSP."
  type        = string
}

variable "zone_id" {
  description = "Cloudflare zone for the site's DNS record."
  type        = string
}
