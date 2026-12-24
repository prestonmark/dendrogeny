variable "name" {
  description = "Resource name, such as dendrogeny-dev-site. Used for the Name tag and record comments."
  type        = string
}

variable "domain_name" {
  description = "Main name on the certificate."
  type        = string
}

variable "subject_alternative_names" {
  description = "Other names on the certificate."
  type        = list(string)
  default     = []
}

variable "zone_id" {
  description = "Cloudflare zone that holds the validation records."
  type        = string
}
