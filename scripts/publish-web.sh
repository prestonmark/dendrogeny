#!/usr/bin/env bash
# Uploads the built web app to an environment's bucket and refreshes CloudFront's copy of
# the pages that aren't cached. The deploy workflow runs this; it also works locally for dev.
#
# Usage: scripts/publish-web.sh <bucket> <distribution-id>
# Build first (pnpm build), and write config.json into apps/web/dist before running:
# files not in the build folder are deleted from the bucket, apart from old assets.
set -euo pipefail

bucket=${1:?usage: publish-web.sh <bucket> <distribution-id>}
distribution=${2:?usage: publish-web.sh <bucket> <distribution-id>}
dist=apps/web/dist
region=${AWS_REGION:-us-east-1}

if [[ ! -f "$dist/index.html" ]]; then
  echo "No build found in $dist. Run pnpm build first." >&2
  exit 1
fi

# Hashed file names change whenever their content does, so browsers may keep them for a year.
# Old assets are kept, so pages already open in a browser keep working after a deploy.
aws s3 sync "$dist/assets" "s3://$bucket/assets" --region "$region" --only-show-errors \
  --cache-control 'public, max-age=31536000, immutable'

# Everything else is checked on every visit, so a deploy shows up straight away.
aws s3 sync "$dist" "s3://$bucket" --region "$region" --only-show-errors --delete \
  --exclude 'assets/*' --cache-control 'no-cache'

# Every app route is served from /index.html (see infra/modules/web/spa-routing.js).
aws cloudfront create-invalidation --distribution-id "$distribution" \
  --paths '/index.html' '/config.json' --query 'Invalidation.Id' --output text
