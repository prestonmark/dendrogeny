terraform {
  required_version = ">= 1.11"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.30"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project     = "dendrogeny"
      Environment = "prod"
      Stack       = "envs/prod"
      ManagedBy   = "terraform"
    }
  }
}

# Reads its API token from the CLOUDFLARE_API_TOKEN environment variable.
provider "cloudflare" {}
