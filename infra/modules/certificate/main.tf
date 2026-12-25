# An ACM certificate validated through DNS records in Cloudflare. Callers pass an AWS
# provider for us-east-1, the only region CloudFront and Cognito custom domains accept.
# The validation records stay in place: ACM uses them again for automatic renewal.

resource "aws_acm_certificate" "this" {
  domain_name               = var.domain_name
  subject_alternative_names = var.subject_alternative_names
  validation_method         = "DNS"

  tags = {
    Name = var.name
  }

  lifecycle {
    create_before_destroy = true
  }
}

locals {
  # ACM returns fully qualified names with a trailing dot; Cloudflare stores them without one.
  validation_records = {
    for option in aws_acm_certificate.this.domain_validation_options : option.domain_name => {
      name    = trimsuffix(option.resource_record_name, ".")
      type    = option.resource_record_type
      content = trimsuffix(option.resource_record_value, ".")
    }
  }
}

resource "cloudflare_dns_record" "validation" {
  for_each = local.validation_records

  zone_id = var.zone_id
  name    = each.value.name
  type    = each.value.type
  content = each.value.content
  ttl     = 1 # automatic
  proxied = false
  comment = "ACM validation for ${each.key} (${var.name}, managed by Terraform)"
}

resource "aws_acm_certificate_validation" "this" {
  certificate_arn         = aws_acm_certificate.this.arn
  validation_record_fqdns = [for record in cloudflare_dns_record.validation : record.name]

  timeouts {
    create = "45m"
  }
}
