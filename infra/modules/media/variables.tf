variable "name_prefix" {
  description = "Resource name prefix, <project>-<env>."
  type        = string
}

variable "site_address" {
  description = "Host name the site is served on, the only origin allowed to upload or read in a browser."
  type        = string
}
