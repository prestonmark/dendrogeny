# Restoring the table from backup

The main table, `dendrogeny-<env>-main`, has point-in-time recovery: DynamoDB can restore it as it was at any second in the last 35 days. A restore always makes a **new** table; it never changes the live one.

Everything here runs from a workstation with your own AWS credentials in us-east-2. The deploy role has none of these permissions. AI sessions use dev only; prod is the owner's.

## Checking that a restore works

```sh
pnpm restore-test --env dev
pnpm restore-test --env prod --time 2026-12-28T09:30:00-05:00
```

1. It restores the live table to `dendrogeny-<env>-restore-<YYYYMMDD-HHmmss>`, at the latest restorable time (a few minutes ago) or the `--time` given. A time needs its time zone, and must be within the last 35 days.
2. It waits for the copy to be ready. Even a small table takes 10 to 30 minutes.
3. It counts trees, people, families, sources and members in the copy and in the live table, and prints the counts side by side. Other items, such as jobs and invitations, are counted but not compared, since they come and go.
4. It deletes the copy, even if something failed.

It prints counts and table names only, never what's in an item.

When it restores the latest time, counts that differ make it fail: run it again if someone changed a tree in the last few minutes. With `--time`, differences are expected for whatever changed since then.

Ctrl-C stops waiting, then deletes the copy once it's ready. Ctrl-C a second time leaves the copy behind. Whenever a copy is left, the script prints the command to delete it:

```sh
aws dynamodb delete-table --table-name dendrogeny-<env>-restore-<YYYYMMDD-HHmmss> --region us-east-2
```

Check for leftovers with `aws dynamodb list-tables --region us-east-2`.

Do this before relatives rely on the site, and again after big changes to how data is stored.

## Restoring for real

Use this when data has been lost or damaged across the table, such as by a bad import or a bug. The plan: put the restored data in a table with the **live table's name**, so the functions, permissions and Terraform need no changes.

In the commands below, `ENV` is `dev` or `prod`, and `TIME` is a moment just before the damage, such as `2026-12-28T09:30:00-05:00`.

1. **Stop writes**, so nothing changes while you work. Every member sees errors until step 9.

   ```sh
   for fn in api import clear; do
     aws lambda put-function-concurrency --function-name dendrogeny-$ENV-$fn \
       --reserved-concurrent-executions 0 --region us-east-2
   done
   ```

2. **Restore a copy and check it**, keeping it:

   ```sh
   pnpm restore-test --env $ENV --time $TIME --keep
   ```

   The counts show what the copy holds compared with the damaged table. Note the copy's name, shown as `RESTORED` below.

3. **Back up the copy**, so it can be restored under the live name:

   ```sh
   aws dynamodb create-backup --table-name $RESTORED --backup-name $RESTORED --region us-east-2
   ```

   Note the `BackupArn`. Wait until `aws dynamodb describe-backup --backup-arn <arn> --region us-east-2` shows `AVAILABLE`.

   Also list the history owners have removed, and when (ADR 0014), while the damaged table is still there. Keep those after `TIME`. It gives IDs only:

   ```sh
   aws dynamodb scan --table-name dendrogeny-$ENV-main --region us-east-2 \
     --filter-expression '#kind = :removed' --projection-expression 'PK, #at, #record' \
     --expression-attribute-names '{"#kind": "kind", "#at": "at", "#record": "record"}' \
     --expression-attribute-values '{":removed": {"S": "history_removed"}}'
   ```

4. **Delete the damaged table.** In prod, turn its deletion protection off first. Its own point-in-time history is kept for 35 days as a system backup, if this goes wrong.

   ```sh
   aws dynamodb update-table --table-name dendrogeny-$ENV-main --no-deletion-protection-enabled --region us-east-2
   aws dynamodb delete-table --table-name dendrogeny-$ENV-main --region us-east-2
   aws dynamodb wait table-not-exists --table-name dendrogeny-$ENV-main --region us-east-2
   ```

5. **Restore the backup under the live name:**

   ```sh
   aws dynamodb restore-table-from-backup --target-table-name dendrogeny-$ENV-main \
     --backup-arn <arn> --billing-mode-override PAY_PER_REQUEST \
     --sse-specification-override Enabled=false --region us-east-2
   aws dynamodb wait table-exists --table-name dendrogeny-$ENV-main --region us-east-2
   ```

   `Enabled=false` keeps the AWS-owned encryption key the stack uses.

6. **Put the table's settings back.** A restored table has no point-in-time recovery, expiry, deletion protection or tags. Run the deploy workflow on `main` from GitHub (Actions, Deploy, Run workflow): Terraform finds the table by name and changes those settings in place. Its plan should change the table, not replace it.

7. **Check the settings:**

   ```sh
   aws dynamodb describe-continuous-backups --table-name dendrogeny-$ENV-main --region us-east-2
   aws dynamodb describe-table --table-name dendrogeny-$ENV-main --region us-east-2 \
     --query 'Table.[TableStatus,DeletionProtectionEnabled,GlobalSecondaryIndexes[0].IndexStatus]'
   ```

8. **Put the files back.** Photos and documents are in the media bucket, not the table (ADR 0015). Some the table now names may have been deleted since `TIME`, and others added since are named by nothing. S3 keeps deleted files for 35 days, as long as the table's own recovery. See what differs, then fix it:

   ```sh
   pnpm restore-files --env $ENV
   pnpm restore-files --env $ENV --apply
   ```

   It prints counts only, and is safe to run again. Do this after step 6, which connects the function that deletes files to the new table, and before anyone can add more. Files it can't put back whole were deleted more than 35 days ago: their photos stay in the tree without a picture.

9. **Start writes again**, then sign in and look around:

   ```sh
   for fn in api import clear; do
     aws lambda delete-function-concurrency --function-name dendrogeny-$ENV-$fn --region us-east-2
   done
   ```

10. **Clean up** the copy and the backup, which cost storage until deleted:

    ```sh
    aws dynamodb delete-table --table-name $RESTORED --region us-east-2
    aws dynamodb delete-backup --backup-arn <arn> --region us-east-2
    ```

Anything members changed between `TIME` and step 1 is lost. Tell them what to add again.

History an owner removed after `TIME` is back too. Ask an owner of each tree listed in step 3 to remove it again.

### Pointing the stack at the copy instead

Possible, but not recommended. Terraform names the table from the environment (`<project>-<env>-main`), so using the copy's name means changing the data module and moving the table in Terraform's state by hand (`terraform state rm`, then `terraform import`), in prod too. The steps above avoid that.

### Recovering a few records

For one person or family deleted by mistake, adding them again by hand, or from a GEDCOM export, is usually simpler than a restore. Copying items back from a restored copy means handling family data at the command line: keep it off shared screens and out of logs and issues.

## What it costs

US East (Ohio) prices, checked December 2026:

| What                          | Price                                                    |
| ----------------------------- | -------------------------------------------------------- |
| Restoring (either kind)       | $0.15 per GB restored                                    |
| On-demand backup              | $0.10 per GB-month, while kept                           |
| A table, including the copy   | Free for the first 25 GB-months, then $0.25 per GB-month |
| Reading it to count           | $0.125 per million read request units                    |
| Point-in-time recovery itself | $0.20 per GB-month, already paid                         |

The dev table is under 1 MB, so a restore test costs far less than a cent. A table of 1 GB would cost about $0.15 a test.

## Permissions

The workstation needs, on the live table: `dynamodb:DescribeContinuousBackups`, `dynamodb:RestoreTableToPointInTime` and `dynamodb:Scan`. On the copy: `dynamodb:DescribeTable`, `dynamodb:Scan`, `dynamodb:DeleteTable`, and the item writes a restore makes (`dynamodb:PutItem`, `dynamodb:UpdateItem`, `dynamodb:DeleteItem`, `dynamodb:GetItem`, `dynamodb:Query`, `dynamodb:BatchWriteItem`). A real restore also needs `dynamodb:CreateBackup`, `dynamodb:DescribeBackup`, `dynamodb:RestoreTableFromBackup`, `dynamodb:UpdateTable`, `dynamodb:DeleteBackup`, and `lambda:PutFunctionConcurrency` and `lambda:DeleteFunctionConcurrency`. Putting files back needs `dynamodb:Scan` on the table, `s3:ListAllMyBuckets`, and on the media bucket `s3:ListBucketVersions`, `s3:DeleteObject` and `s3:DeleteObjectVersion`.
