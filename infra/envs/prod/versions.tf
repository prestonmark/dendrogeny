terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.8"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.30"
    }
  }
}

locals {
  default_tags = {
    Project     = "dendrogeny"
    Environment = "prod"
    Stack       = "envs/prod"
    ManagedBy   = "terraform"
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = local.default_tags
  }
}

# CloudFront and Cognito custom domains only accept ACM certificates from us-east-1,
# so certificates are created there and everything else in var.aws_region (ADR 0007).
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = local.default_tags
  }
}

# Reads its API token from the CLOUDFLARE_API_TOKEN environment variable.
provider "cloudflare" {}
