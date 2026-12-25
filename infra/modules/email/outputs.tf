output "identity_arn" {
  description = "ARN of the SES domain identity, for Cognito's email configuration."
  value       = aws_sesv2_email_identity.this.arn
}

output "sender_address" {
  description = "Address that sign-in codes and invitations are sent from."
  value       = "noreply@${var.sender_domain}"
}
