output "function_name" {
  description = "Name of the history Lambda function."
  value       = module.function.function_name
}

output "failure_queue_name" {
  description = "Queue holding stream batches the history function couldn't save."
  value       = aws_sqs_queue.failures.name
}
