output "user_pool_id" {
  description = "ID of the user pool."
  value       = aws_cognito_user_pool.this.id
}

output "user_pool_arn" {
  description = "ARN of the user pool, for the invite script's and trigger's permissions."
  value       = aws_cognito_user_pool.this.arn
}

output "web_client_id" {
  description = "Public client ID for the web app."
  value       = aws_cognito_user_pool_client.web.id
}

output "issuer" {
  description = "Token issuer, for the API's JWT authorizer."
  value       = "https://cognito-idp.${data.aws_region.current.region}.amazonaws.com/${aws_cognito_user_pool.this.id}"
}
