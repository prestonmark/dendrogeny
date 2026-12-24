output "arn" {
  description = "ARN of the certificate, available once it is issued."
  value       = aws_acm_certificate_validation.this.certificate_arn
}
