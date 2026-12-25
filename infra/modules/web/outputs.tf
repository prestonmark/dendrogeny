output "bucket_name" {
  description = "Bucket the deploy workflow uploads the web app to."
  value       = aws_s3_bucket.web.bucket
}

output "distribution_id" {
  description = "CloudFront distribution ID, for cache invalidations."
  value       = aws_cloudfront_distribution.site.id
}

output "site_record_id" {
  description = "ID of the site's DNS record, for resources that need the site address to resolve."
  value       = cloudflare_dns_record.site.id
}

output "distribution_arn" {
  description = "CloudFront distribution ARN."
  value       = aws_cloudfront_distribution.site.arn
}
