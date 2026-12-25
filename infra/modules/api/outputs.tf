output "api_id" {
  description = "ID of the HTTP API."
  value       = aws_apigatewayv2_api.this.id
}

output "api_domain_name" {
  description = "Host name of the API's default endpoint, which CloudFront uses as the /api/* origin."
  value       = replace(aws_apigatewayv2_api.this.api_endpoint, "https://", "")
}

output "function_name" {
  description = "Name of the API Lambda function."
  value       = module.function.function_name
}
