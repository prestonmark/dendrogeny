output "state_bucket" {
  description = "Bucket for Terraform state. Put it in each stack's backend.hcl."
  value       = aws_s3_bucket.state.bucket
}

output "aws_region" {
  description = "Region of the state bucket and project resources."
  value       = var.aws_region
}

output "deploy_role_arns" {
  description = "Role ARN per environment. Store each as the AWS_DEPLOY_ROLE_ARN variable of the matching GitHub environment."
  value       = { for env, role in aws_iam_role.deploy : env => role.arn }
}

output "permissions_boundary_arns" {
  description = "Boundary each environment's application roles must use."
  value       = { for env, policy in aws_iam_policy.workload_boundary : env => policy.arn }
}
