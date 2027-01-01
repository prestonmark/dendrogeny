import { getRouteApi, Link, Outlet, useMatch } from '@tanstack/react-router'
import { useEffect } from 'react'
import { ApiError } from '../api.ts'
import { Loading } from '../brand/Loading.tsx'
import { HeaderSearch } from '../search/HeaderSearch.tsx'
import { BRAND_LINK, BrandName, Header, Main, SitePage } from '../shell/Header.tsx'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useGraph, useMe } from '../shell/queries.ts'
import { Footer } from '../shell/SignInGate.tsx'
import { TreeContext } from './tree-context.tsx'
import { preloadTreeView } from './TreePage.tsx'

const route = getRouteApi('/_app/trees/$treeId')

/**
 * Every page in a tree: the header with the tree's name, search and menu, and the tree's
 * graph, loaded once and shared by the pages under it (ADR 0010).
 */
export function TreeLayout() {
  const { treeId } = route.useParams()
  // The tree itself uses the whole width; the tree's other pages keep a reading column.
  const onTree = useMatch({ from: '/_app/trees/$treeId/', shouldThrow: false }) !== undefined
  const me = useMe()
  const tree = me.data?.trees.find((candidate) => candidate.treeId === treeId)
  const graph = useGraph(treeId, tree !== undefined)
  useEffect(preloadTreeView, [])

  if (me.isPending) {
    return (
      <SitePage>
        <Loading>Loading the tree…</Loading>
      </SitePage>
    )
  }
  if (me.isError) {
    return (
      <SitePage>
        <LoadError error={me.error} what="your trees" onRetry={() => void me.refetch()} />
      </SitePage>
    )
  }
  const refused = graph.error instanceof ApiError && graph.error.status === 403
  if (!tree || refused) return <TreeNotFound />

  return (
    <div className="flex min-h-dvh flex-col">
      <Header
        tree={tree}
        brand={
          <Link to="/trees/$treeId" params={{ treeId }} className={BRAND_LINK}>
            <BrandName>{tree.name}</BrandName>
          </Link>
        }
      >
        {graph.data && (
          <TreeContext.Provider value={{ tree, graph: graph.data }}>
            <HeaderSearch graph={graph.data} treeId={treeId} />
          </TreeContext.Provider>
        )}
      </Header>
      <Main wide={onTree}>
        {graph.data ? (
          // A failed check in the background keeps showing the copy already loaded.
          <TreeContext.Provider value={{ tree, graph: graph.data }}>
            <Outlet />
          </TreeContext.Provider>
        ) : graph.isError ? (
          <LoadError error={graph.error} what="the tree" onRetry={() => void graph.refetch()} />
        ) : (
          <Loading>Loading the tree…</Loading>
        )}
      </Main>
      <div className="w-full px-4 pb-4 sm:px-6">
        <Footer />
      </div>
    </div>
  )
}

/** The same for a tree that doesn't exist and one the person isn't in, as the API answers. */
function TreeNotFound() {
  usePageTitle('Tree not found')
  return (
    <SitePage>
      <PageHeading>Tree not found</PageHeading>
      <p className="text-quiet">This tree doesn&apos;t exist, or you aren&apos;t a member of it.</p>
      <Link to="/" className="self-start text-accent underline underline-offset-4 hover:text-ink">
        Your trees
      </Link>
    </SitePage>
  )
}
