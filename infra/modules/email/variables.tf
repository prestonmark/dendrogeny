variable "name_prefix" {
  description = "Resource name prefix, <project>-<env>."
  type        = string
}

variable "domain" {
  description = "Registered domain, where the DMARC record goes."
  type        = string
}

variable "sender_domain" {
  description = "Domain email is sent from: the environment address, such as dev.example.com."
  type        = string
}

variable "zone_id" {
  description = "Cloudflare zone for the DKIM, MAIL FROM and DMARC records."
  type        = string
}

variable "manage_dmarc" {
  description = "Create the domain-wide DMARC record. Only one stack (prod) should."
  type        = bool
}
