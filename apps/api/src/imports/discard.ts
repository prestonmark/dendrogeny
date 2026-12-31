import type { ClearStarter } from '../clear/starter.ts'
import { deleteKept, type ProposalStore } from './files.ts'
import type { ImportRepository } from './repository.ts'

/**
 * A clear starter that first deletes what the tree's merged imports keep for review (ADR 0014),
 * so a cleared or deleted tree leaves none of its family data behind for the days a proposal
 * lasts. The clear deletes the jobs themselves, however it was asked for.
 */
export function discardingProposals(
  starter: ClearStarter,
  { imports, proposals }: { imports: ImportRepository; proposals: ProposalStore },
): ClearStarter {
  return {
    async start(request) {
      const jobs = await imports.list(request.treeId)
      await Promise.all(
        jobs
          .filter(({ merge }) => merge)
          .map(({ id }) => deleteKept(proposals, request.treeId, id)),
      )
      await starter.start(request)
    },
  }
}
