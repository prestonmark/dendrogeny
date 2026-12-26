output "bucket_name" {
  description = "Name of the transfers bucket."
  value       = aws_s3_bucket.this.id
}

output "bucket_arn" {
  description = "ARN of the transfers bucket. Object ARNs are this followed by /<key>."
  value       = aws_s3_bucket.this.arn
}

output "upload_origin" {
  description = "The bucket's regional address, where browsers post uploads. The site's CSP allows it."
  value       = "https://${aws_s3_bucket.this.bucket_regional_domain_name}"
}
