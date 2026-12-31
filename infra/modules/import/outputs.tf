output "function_name" {
  description = "Name of the import Lambda function."
  value       = module.function.function_name
}

output "function_arn" {
  description = "ARN of the import Lambda function, which the API may invoke."
  value       = module.function.function_arn
}
