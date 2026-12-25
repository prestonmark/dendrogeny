# Email sending for one environment: an SES domain identity for the environment address,
# signed with Easy DKIM, with a custom MAIL FROM subdomain so SPF aligns with the sender.
# Records on the zone apex (MX, SPF) belong to Cloudflare Email Routing and aren't touched.

data "aws_region" "current" {}

locals {
  mail_from_domain = "mail.${var.sender_domain}"
}

resource "aws_sesv2_email_identity" "this" {
  email_identity = var.sender_domain

  dkim_signing_attributes {
    next_signing_key_length = "RSA_2048_BIT"
  }

  tags = {
    Name = "${var.name_prefix}-email"
  }
}

# Easy DKIM always issues three tokens. They're only known after the identity exists,
# so the records are counted rather than keyed by token.
resource "cloudflare_dns_record" "dkim" {
  count = 3

  zone_id = var.zone_id
  name    = "${aws_sesv2_email_identity.this.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.sender_domain}"
  type    = "CNAME"
  content = "${aws_sesv2_email_identity.this.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"
  ttl     = 1 # automatic
  proxied = false
  comment = "SES DKIM ${count.index + 1} for ${var.sender_domain} (${var.name_prefix}, managed by Terraform)"
}

resource "aws_sesv2_email_identity_mail_from_attributes" "this" {
  email_identity         = aws_sesv2_email_identity.this.email_identity
  mail_from_domain       = local.mail_from_domain
  behavior_on_mx_failure = "USE_DEFAULT_VALUE"

  depends_on = [cloudflare_dns_record.mail_from_mx, cloudflare_dns_record.mail_from_spf]
}

resource "cloudflare_dns_record" "mail_from_mx" {
  zone_id  = var.zone_id
  name     = local.mail_from_domain
  type     = "MX"
  content  = "feedback-smtp.${data.aws_region.current.region}.amazonses.com"
  priority = 10
  ttl      = 1
  comment  = "SES bounces for ${var.sender_domain} (${var.name_prefix}, managed by Terraform)"
}

resource "cloudflare_dns_record" "mail_from_spf" {
  zone_id = var.zone_id
  name    = local.mail_from_domain
  type    = "TXT"
  content = "\"v=spf1 include:amazonses.com ~all\""
  ttl     = 1
  comment = "SPF for SES mail from ${var.sender_domain} (${var.name_prefix}, managed by Terraform)"
}

# DMARC is published once for the whole domain and covers its subdomains, including dev,
# so only the prod stack creates it. Start by monitoring (p=none) before enforcing.
resource "cloudflare_dns_record" "dmarc" {
  count = var.manage_dmarc ? 1 : 0

  zone_id = var.zone_id
  name    = "_dmarc.${var.domain}"
  type    = "TXT"
  content = "\"v=DMARC1; p=none; adkim=r; aspf=r\""
  ttl     = 1
  comment = "DMARC for ${var.domain} (${var.name_prefix}, managed by Terraform)"
}
