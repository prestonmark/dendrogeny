variable "name_prefix" {
  description = "Resource name prefix, <project>-<env>."
  type        = string
}

variable "deletion_protection" {
  description = "Turn on DynamoDB deletion protection and Terraform's prevent_destroy (prod)."
  type        = bool
}
