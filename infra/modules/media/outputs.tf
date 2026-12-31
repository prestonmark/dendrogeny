output "bucket_name" {
  description = "Name of the media bucket."
  value       = aws_s3_bucket.this.id
}

output "bucket_arn" {
  description = "ARN of the media bucket. Object ARNs are this followed by /<key>."
  value       = aws_s3_bucket.this.arn
}

output "origin" {
  description = "The bucket's regional address, where browsers post uploads and read files. The site's CSP allows it."
  value       = "https://${aws_s3_bucket.this.bucket_regional_domain_name}"
}
