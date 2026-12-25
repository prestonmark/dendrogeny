variable "name" {
  description = "Function, role and log group name, <project>-<env>-<function>."
  type        = string
}

variable "description" {
  description = "What the function does."
  type        = string
}

variable "source_dir" {
  description = "Folder holding the built index.mjs, such as apps/api/dist/<function>. Run pnpm build first."
  type        = string
}

variable "permissions_boundary_arn" {
  description = "The environment's permissions boundary, required on every application role."
  type        = string
}

variable "memory_size" {
  description = "Memory in MB. CPU scales with it."
  type        = number
  default     = 256
}

variable "timeout" {
  description = "Timeout in seconds."
  type        = number
  default     = 10
}

variable "log_retention_days" {
  description = "How long CloudWatch keeps the function's logs."
  type        = number
}

variable "environment_variables" {
  description = "Extra environment variables. Never put secrets or personal data here."
  type        = map(string)
  default     = {}
}
