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
