# 0002. DynamoDB, with the whole tree loaded into the browser

- Status: Accepted
- Date: 2026-12-20

## Context

Family trees are graphs, which suggests a relational or graph database. But one family's tree is small: a few thousand people is a few megabytes. Aurora Serverless v2 can now scale to zero, yet resuming takes up to about 15 seconds, and with occasional visitors most visits would wait for it.

## Decision

- Use one DynamoDB table with on-demand billing and point-in-time recovery.
- Partition key `TREE#<treeId>`; sort keys `META`, `PERSON#<id>`, `FAMILY#<id>`, `SOURCE#<id>`, `MEMBER#<userId>`, `IMPORT#<id>`. One secondary index finds the trees a user belongs to.
- `GET /api/trees/{id}/graph` returns a compact copy of every person and family. The browser does search, ancestors, descendants and relationship finding in memory.
- The tree's version number, increased on every change, is the ETag, so an unchanged tree is not downloaded again.
- Each record carries a version number for optimistic locking; changes to several records use transactions.

## Consequences

- No database wake-up delay, and storage stays inside the free tier.
- Ad hoc reporting is harder than with SQL; GEDCOM export covers offline analysis.
- If a tree ever grows beyond what fits comfortably in a browser (tens of thousands of people), the graph endpoint will need paging or a precomputed snapshot in S3.
