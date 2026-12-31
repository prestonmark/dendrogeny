output "site_name" {
  description = "Name the site shows to people, written into the web app's config.json."
  value       = var.site_name
}

output "contact_email" {
  description = "Contact address for the privacy policy, written into the web app's config.json."
  value       = var.contact_email
}

output "creator_name" {
  description = "Who built the site, for the About page, written into the web app's config.json."
  value       = var.creator_name
}

output "site_address" {
  description = "Host name of the web app and API."
  value       = local.site_address
}

output "auth_address" {
  description = "Host name of the Cognito managed sign-in pages."
  value       = local.auth_address
}

output "certificate_arn" {
  description = "ACM certificate covering the site and sign-in addresses."
  value       = module.certificate.arn
}

output "table_name" {
  description = "Name of the main DynamoDB table."
  value       = module.data.table_name
}

output "table_arn" {
  description = "ARN of the main DynamoDB table."
  value       = module.data.table_arn
}

output "transfers_bucket_name" {
  description = "Bucket for import uploads and exports."
  value       = module.transfers.bucket_name
}

output "media_bucket_name" {
  description = "Bucket for photos and documents."
  value       = module.media.bucket_name
}

output "web_bucket_name" {
  description = "Bucket the deploy workflow uploads the web app to."
  value       = module.web.bucket_name
}

output "distribution_id" {
  description = "CloudFront distribution ID, for cache invalidations."
  value       = module.web.distribution_id
}

output "email_identity_arn" {
  description = "ARN of the SES domain identity."
  value       = module.email.identity_arn
}

output "sender_address" {
  description = "Address that sign-in codes and invitations are sent from."
  value       = module.email.sender_address
}

output "user_pool_id" {
  description = "ID of the Cognito user pool."
  value       = module.auth.user_pool_id
}

output "user_pool_arn" {
  description = "ARN of the Cognito user pool."
  value       = module.auth.user_pool_arn
}

output "web_client_id" {
  description = "Public Cognito client ID for the web app."
  value       = module.auth.web_client_id
}

output "issuer" {
  description = "Token issuer for the API's JWT authorizer."
  value       = module.auth.issuer
}

output "api_function_name" {
  description = "Name of the API Lambda function."
  value       = module.api.function_name
}

output "import_function_name" {
  description = "Name of the import Lambda function."
  value       = module.import.function_name
}

output "clear_function_name" {
  description = "Name of the clear Lambda function."
  value       = module.clear.function_name
}
