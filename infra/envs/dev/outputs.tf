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
