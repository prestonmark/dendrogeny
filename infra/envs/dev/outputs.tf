output "site_name" {
  description = "Name the site shows to people, written into the web app's config.json."
  value       = module.environment.site_name
}

output "contact_email" {
  description = "Contact address for the privacy policy, written into the web app's config.json."
  value       = module.environment.contact_email
}

output "creator_name" {
  description = "Who built the site, for the web app's config.json."
  value       = module.environment.creator_name
}

output "site_address" {
  description = "Host name of the web app and API."
  value       = module.environment.site_address
}

output "auth_address" {
  description = "Host name of the Cognito managed sign-in pages."
  value       = module.environment.auth_address
}

output "certificate_arn" {
  description = "ACM certificate covering the site and sign-in addresses."
  value       = module.environment.certificate_arn
}

output "table_name" {
  description = "Name of the main DynamoDB table."
  value       = module.environment.table_name
}

output "web_bucket_name" {
  description = "Bucket the deploy workflow uploads the web app to."
  value       = module.environment.web_bucket_name
}

output "distribution_id" {
  description = "CloudFront distribution ID, for cache invalidations."
  value       = module.environment.distribution_id
}

output "sender_address" {
  description = "Address that sign-in codes and invitations are sent from."
  value       = module.environment.sender_address
}

output "user_pool_id" {
  description = "ID of the Cognito user pool."
  value       = module.environment.user_pool_id
}

output "web_client_id" {
  description = "Public Cognito client ID for the web app."
  value       = module.environment.web_client_id
}

output "issuer" {
  description = "Token issuer for the API's JWT authorizer."
  value       = module.environment.issuer
}
