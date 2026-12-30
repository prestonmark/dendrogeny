output "table_name" {
  description = "Name of the main table."
  value       = local.table_name_out
}

output "table_arn" {
  description = "ARN of the main table. Index ARNs are this followed by /index/<name>."
  value       = local.table_arn
}

output "stream_arn" {
  description = "ARN of the main table's stream, with old and new images, for the history function."
  value       = local.stream_arn
}
