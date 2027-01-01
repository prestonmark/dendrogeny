import type { Change, TreeGraph } from '@dendrogeny/domain'
import { describe, expect, it, vi } from 'vitest'
import { ApiError, createApi } from './api.ts'
import { PROPOSAL } from './testing/review.ts'

describe('fetchMe', () => {
  it('sends the access token and returns the response', async () => {
    const me = { userId: 'user-1', trees: [{ treeId: 't1', name: 'Tree', role: 'viewer' }] }
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json(me)))
    expect(await createApi(fetchFn).fetchMe('token-1')).toEqual(me)
    expect(fetchFn).toHaveBeenCalledWith('/api/me', {
      headers: { Authorization: 'Bearer token-1' },
    })
  })

  it('fails with the status when the API refuses', async () => {
    const fetchFn = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ message: 'Unauthorized' }, { status: 401 })),
    )
    const error: unknown = await createApi(fetchFn)
      .fetchMe('token-1')
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(401)
  })

  it('fails when the response has the wrong shape', async () => {
    const fetchFn = vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ trees: 'none' })))
    await expect(createApi(fetchFn).fetchMe('token-1')).rejects.toThrow(/unexpected response/)
  })
})

const TREE = '11111111-1111-4111-8111-111111111111'
const JOB = '22222222-2222-4222-8222-222222222222'

/** The requests a fake fetch received, as [url, init]. */
function fakeFetch(...responses: Response[]) {
  const queue = [...responses]
  return vi.fn<typeof fetch>(() => {
    const next = queue.shift()
    return next ? Promise.resolve(next) : Promise.reject(new Error('no response'))
  })
}

function requestOf(fetchFn: ReturnType<typeof fakeFetch>, index = 0) {
  const [url, init] = fetchFn.mock.calls[index] ?? []
  return { url: typeof url === 'string' ? url : '', init: init ?? {} }
}

describe('startImport', () => {
  it("posts the file's size, and only its size, with the access token", async () => {
    const started = {
      importId: JOB,
      upload: { url: 'https://transfers.example.com/', fields: { key: `imports/${TREE}/${JOB}` } },
      expiresAt: '2026-12-26T10:15:00.000Z',
    }
    const fetchFn = fakeFetch(Response.json(started, { status: 201 }))
    expect(await createApi(fetchFn).startImport('token-1', TREE, 5000)).toEqual(started)

    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/imports`)
    expect(init.method).toBe('POST')
    expect(init.headers).toEqual({
      Authorization: 'Bearer token-1',
      'Content-Type': 'application/json',
    })
    expect(init.body).toBe('{"size":5000}')
  })

  it("fails with the API's error code, so the page can explain it", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'tree_not_empty' }, { status: 409 }))
    const error: unknown = await createApi(fetchFn)
      .startImport('token-1', TREE, 5000)
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 409, code: 'tree_not_empty' })
  })
})

describe('uploadToStorage', () => {
  const upload = {
    url: 'https://transfers.example.com/',
    fields: { key: `imports/${TREE}/${JOB}`, Policy: 'policy', 'X-Amz-Signature': 'sig' },
  }

  it('posts the fields, then the file last, straight to storage, without the access token', async () => {
    const fetchFn = fakeFetch(new Response(null, { status: 204 }))
    const file = new File(['0 HEAD\n0 TRLR\n'], 'family.ged')
    await createApi(fetchFn).uploadToStorage(upload, file)

    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(upload.url)
    expect(init.method).toBe('POST')
    expect(init.headers).toBeUndefined()
    const form = init.body as FormData
    expect([...form.keys()]).toEqual(['key', 'Policy', 'X-Amz-Signature', 'file'])
    expect(form.get('key')).toBe(upload.fields.key)
    expect(await (form.get('file') as Blob).text()).toBe('0 HEAD\n0 TRLR\n')
  })

  it('fails with the status when storage refuses the file', async () => {
    const fetchFn = fakeFetch(
      new Response('<Error><Code>EntityTooLarge</Code></Error>', { status: 400 }),
    )
    await expect(
      createApi(fetchFn).uploadToStorage(upload, new File(['x'], 'family.ged')),
    ).rejects.toMatchObject({ status: 400 })
  })
})

describe('fetchImport', () => {
  it("reads an import job's state", async () => {
    const job = {
      id: JOB,
      createdAt: '2026-12-26T10:00:00.000Z',
      state: 'running',
      startedAt: '2026-12-26T10:01:00.000Z',
    }
    const fetchFn = fakeFetch(Response.json(job))
    expect(await createApi(fetchFn).fetchImport('token-1', TREE, JOB)).toEqual(job)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/imports/${JOB}`)
    expect(init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  it('fails when the job has the wrong shape', async () => {
    const fetchFn = fakeFetch(Response.json({ id: JOB, state: 'lost' }))
    await expect(createApi(fetchFn).fetchImport('token-1', TREE, JOB)).rejects.toThrow(
      /unexpected response/,
    )
  })
})

// A merged import (#203).
describe('importing into a tree with people in it', () => {
  it('asks for the file to be merged', async () => {
    const started = {
      importId: JOB,
      upload: { url: 'https://transfers.example.com/', fields: {} },
      expiresAt: '2026-12-26T10:15:00.000Z',
    }
    const fetchFn = fakeFetch(Response.json(started, { status: 201 }))
    await createApi(fetchFn).startImport('token-1', TREE, 5000, { merge: true })
    expect(requestOf(fetchFn).init.body).toBe('{"size":5000,"merge":true}')
  })

  it('finds the import under way, if there is one', async () => {
    const answer = { current: { id: JOB, state: 'review', expiresAt: '2027-01-02T12:00:00.000Z' } }
    const fetchFn = fakeFetch(Response.json(answer))
    expect(await createApi(fetchFn).fetchCurrentImport('token-1', TREE)).toEqual(answer)
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/imports`)
  })

  it('reads a proposal from its link, without the access token', async () => {
    const url = 'https://transfers.example.com/proposals/one?X-Amz-Signature=sig'
    const fetchFn = fakeFetch(Response.json(PROPOSAL))
    expect(await createApi(fetchFn).fetchProposal(url)).toEqual(PROPOSAL)
    const [asked, init] = fetchFn.mock.calls[0] ?? []
    expect(asked).toBe(url)
    expect(JSON.stringify(init ?? {})).not.toContain('Authorization')
  })

  it("fails when a proposal's link has stopped working, or it has the wrong shape", async () => {
    const refused = fakeFetch(new Response('<Error/>', { status: 403 }))
    await expect(createApi(refused).fetchProposal('https://x.example.com/')).rejects.toMatchObject({
      status: 403,
    })
    const broken = fakeFetch(Response.json({ matches: 1 }))
    await expect(createApi(broken).fetchProposal('https://x.example.com/')).rejects.toThrow(
      /unexpected response/,
    )
  })

  it('applies the matches accepted, or has the file compared again', async () => {
    const job = {
      id: JOB,
      createdAt: '2026-12-26T10:00:00.000Z',
      state: 'applying',
      startedAt: '2026-12-26T10:01:00.000Z',
    }
    const body = { treeVersion: 7, accept: [{ file: JOB, person: TREE }] }
    const applying = fakeFetch(Response.json(job, { status: 202 }))
    expect(await createApi(applying).applyImport('token-1', TREE, JOB, body)).toEqual(job)
    expect(requestOf(applying).url).toBe(`/api/trees/${TREE}/imports/${JOB}/apply`)
    expect(requestOf(applying).init.method).toBe('POST')
    expect(JSON.parse(requestOf(applying).init.body as string)).toEqual(body)

    const matching = fakeFetch(Response.json({ ...job, state: 'matching' }, { status: 202 }))
    await createApi(matching).rematchImport('token-1', TREE, JOB)
    expect(requestOf(matching).url).toBe(`/api/trees/${TREE}/imports/${JOB}/rematch`)
    expect(requestOf(matching).init.method).toBe('POST')
  })
})

describe('startExport', () => {
  it('asks for an export and returns its download link and file name', async () => {
    const exported = {
      exportId: JOB,
      url: 'https://transfers.example.com/exports/file?X-Amz-Signature=sig',
      fileName: 'Ash Family 2026-12-26.ged',
      expiresAt: '2026-12-26T10:15:00.000Z',
    }
    const fetchFn = fakeFetch(Response.json(exported))
    expect(await createApi(fetchFn).startExport('token-1', TREE)).toEqual(exported)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/exports`)
    expect(init.method).toBe('POST')
  })
})

describe('startClear and fetchClear', () => {
  const running = { id: JOB, state: 'running', startedAt: '2026-12-26T10:00:00.000Z' }

  it('posts the typed name as confirmation and returns the running job', async () => {
    const fetchFn = fakeFetch(Response.json(running, { status: 202 }))
    expect(await createApi(fetchFn).startClear('token-1', TREE, 'Ash Family')).toEqual(running)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/clears`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"confirm":"Ash Family"}')
  })

  it("reads a clear job's state", async () => {
    const done = {
      ...running,
      state: 'done',
      finishedAt: '2026-12-26T10:00:20.000Z',
      deleted: { people: 40, families: 15, sources: 3, rawRecords: 2, imports: 1 },
    }
    const fetchFn = fakeFetch(Response.json(done))
    expect(await createApi(fetchFn).fetchClear('token-1', TREE, JOB)).toEqual(done)
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/clears/${JOB}`)
  })

  it("fails with the API's error code", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'import_in_progress' }, { status: 409 }))
    await expect(
      createApi(fetchFn).startClear('token-1', TREE, 'Ash Family'),
    ).rejects.toMatchObject({ status: 409, code: 'import_in_progress' })
  })
})

describe('createTree', () => {
  it('posts the name and returns the new tree, owned by the caller', async () => {
    const created = { treeId: TREE, name: 'Scenario tree', role: 'owner' }
    const fetchFn = fakeFetch(Response.json(created, { status: 201 }))
    expect(await createApi(fetchFn).createTree('token-1', 'Scenario tree')).toEqual(created)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe('/api/trees')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"name":"Scenario tree"}')
  })

  it("fails with the API's error code, such as the limit on trees", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'tree_limit' }, { status: 409 }))
    await expect(createApi(fetchFn).createTree('token-1', 'Scenario tree')).rejects.toMatchObject({
      status: 409,
      code: 'tree_limit',
    })
  })
})

describe('startClone and fetchClone (#219)', () => {
  const running = { id: JOB, state: 'running', startedAt: '2026-12-31T10:00:00.000Z' }

  it('posts the name to the tree being cloned, and returns the new tree and its job', async () => {
    const started = {
      tree: { treeId: 'tree-copy', name: 'Copy of Ash Family', role: 'owner' },
      clone: running,
    }
    const fetchFn = fakeFetch(Response.json(started, { status: 202 }))
    expect(await createApi(fetchFn).startClone('token-1', TREE, 'Copy of Ash Family')).toEqual(
      started,
    )
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/clones`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"name":"Copy of Ash Family"}')
  })

  it("reads a clone's state, under the new tree", async () => {
    const done = {
      ...running,
      state: 'done',
      finishedAt: '2026-12-31T10:00:20.000Z',
      copied: { people: 40, families: 15, sources: 3, rawRecords: 2 },
    }
    const fetchFn = fakeFetch(Response.json(done))
    expect(await createApi(fetchFn).fetchClone('token-1', TREE, JOB)).toEqual(done)
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/clones/${JOB}`)
  })

  it("fails with the API's error code", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'tree_limit' }, { status: 409 }))
    await expect(
      createApi(fetchFn).startClone('token-1', TREE, 'Copy of Ash Family'),
    ).rejects.toMatchObject({ status: 409, code: 'tree_limit' })
  })
})

describe('startDeletion and fetchDeletion', () => {
  const running = { id: JOB, state: 'running', startedAt: '2026-12-26T10:00:00.000Z' }

  it('posts the typed name as confirmation and returns the running job', async () => {
    const fetchFn = fakeFetch(Response.json(running, { status: 202 }))
    expect(await createApi(fetchFn).startDeletion('token-1', TREE, 'Ash Family')).toEqual(running)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/deletions`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"confirm":"Ash Family"}')
  })

  it("reads a deletion's state", async () => {
    const fetchFn = fakeFetch(Response.json(running))
    expect(await createApi(fetchFn).fetchDeletion('token-1', TREE, JOB)).toEqual(running)
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/deletions/${JOB}`)
  })

  it("fails with the API's error code, such as for the only tree owned", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'last_owned_tree' }, { status: 409 }))
    await expect(
      createApi(fetchFn).startDeletion('token-1', TREE, 'Ash Family'),
    ).rejects.toMatchObject({ status: 409, code: 'last_owned_tree' })
  })
})

describe('fetchGraph', () => {
  const graph: TreeGraph = {
    treeVersion: 7,
    people: [{ id: '33333333-3333-4333-8333-333333333331', sex: 'female', name: 'Ivy Larkspur' }],
    families: [],
  }

  it('fetches the graph with the access token, and no If-None-Match the first time', async () => {
    const fetchFn = fakeFetch(Response.json(graph, { headers: { ETag: 'W/"7"' } }))
    expect(await createApi(fetchFn).fetchGraph('token-1', TREE)).toEqual(graph)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/graph`)
    expect(init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  it('asks whether the copy it has is still current, and keeps that copy on 304', async () => {
    const fetchFn = fakeFetch(new Response(null, { status: 304 }))
    const known = { ...graph }
    expect(await createApi(fetchFn).fetchGraph('token-1', TREE, known)).toBe(known)
    expect(requestOf(fetchFn).init.headers).toEqual({
      Authorization: 'Bearer token-1',
      'If-None-Match': 'W/"7"',
    })
  })

  it('returns the newer graph when the tree has changed', async () => {
    const newer = { ...graph, treeVersion: 8 }
    const fetchFn = fakeFetch(Response.json(newer))
    expect(await createApi(fetchFn).fetchGraph('token-1', TREE, graph)).toEqual(newer)
  })

  it('fails when the graph has the wrong shape', async () => {
    const fetchFn = fakeFetch(Response.json({ ...graph, people: 'none' }))
    await expect(createApi(fetchFn).fetchGraph('token-1', TREE)).rejects.toThrow(
      /unexpected response/,
    )
  })

  it("fails with the status when the API refuses, as for a tree that isn't yours", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'forbidden' }, { status: 403 }))
    const error: unknown = await createApi(fetchFn)
      .fetchGraph('token-1', TREE)
      .catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    expect((error as ApiError).status).toBe(403)
    expect((error as ApiError).code).toBe('forbidden')
  })
})

describe('fetchPerson, fetchFamily and fetchSource', () => {
  const PERSON = '33333333-3333-4333-8333-333333333331'
  const FAMILY = '44444444-4444-4444-8444-444444444441'
  const SOURCE = '55555555-5555-4555-8555-555555555551'
  const person = { id: PERSON, sex: 'female', names: [{ given: 'Ivy' }], version: 3 }
  const family = { id: FAMILY, partners: [PERSON], children: [], version: 1 }
  const source = { id: SOURCE, title: 'Parish register', version: 1 }

  it('read one full record each, with the access token', async () => {
    const fetchFn = fakeFetch(Response.json(person), Response.json(family), Response.json(source))
    const api = createApi(fetchFn)
    expect(await api.fetchPerson('token-1', TREE, PERSON)).toEqual(person)
    expect(await api.fetchFamily('token-1', TREE, FAMILY)).toEqual(family)
    expect(await api.fetchSource('token-1', TREE, SOURCE)).toEqual(source)
    expect([0, 1, 2].map((index) => requestOf(fetchFn, index).url)).toEqual([
      `/api/trees/${TREE}/people/${PERSON}`,
      `/api/trees/${TREE}/families/${FAMILY}`,
      `/api/trees/${TREE}/sources/${SOURCE}`,
    ])
    expect(requestOf(fetchFn).init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  it('encode the record ID', async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'not_found' }, { status: 404 }))
    await createApi(fetchFn)
      .fetchPerson('token-1', TREE, '../graph')
      .catch(() => undefined)
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/people/..%2Fgraph`)
  })

  it('fail when the record has the wrong shape', async () => {
    const fetchFn = fakeFetch(Response.json({ ...person, names: 'Ivy' }))
    await expect(createApi(fetchFn).fetchPerson('token-1', TREE, PERSON)).rejects.toThrow(
      /unexpected response/,
    )
  })
})

describe('setMyPerson and setHomePerson', () => {
  const PERSON = '33333333-3333-4333-8333-333333333331'

  it('put the person, or null to clear it, and return the link', async () => {
    const fetchFn = fakeFetch(
      Response.json({ personId: PERSON }),
      Response.json({ personId: null }),
    )
    const api = createApi(fetchFn)
    expect(await api.setMyPerson('token-1', TREE, PERSON)).toEqual({ personId: PERSON })
    expect(await api.setHomePerson('token-1', TREE, null)).toEqual({ personId: null })

    const mine = requestOf(fetchFn, 0)
    expect(mine.url).toBe(`/api/trees/${TREE}/my-person`)
    expect(mine.init.method).toBe('PUT')
    expect(mine.init.body).toBe(JSON.stringify({ personId: PERSON }))
    expect(mine.init.headers).toEqual({
      Authorization: 'Bearer token-1',
      'Content-Type': 'application/json',
    })
    const home = requestOf(fetchFn, 1)
    expect(home.url).toBe(`/api/trees/${TREE}/home-person`)
    expect(home.init.method).toBe('PUT')
    expect(home.init.body).toBe(JSON.stringify({ personId: null }))
  })

  it("fail with the API's error code, such as a tree busy with an import", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'import_in_progress' }, { status: 409 }))
    const error: unknown = await createApi(fetchFn)
      .setMyPerson('token-1', TREE, PERSON)
      .catch((caught: unknown) => caught)
    expect((error as ApiError).status).toBe(409)
    expect((error as ApiError).code).toBe('import_in_progress')
  })
})

describe('saveChanges', () => {
  const PERSON = '33333333-3333-4333-8333-333333333331'
  const change: Change = {
    action: 'create',
    type: 'person',
    record: { id: PERSON, sex: 'female', names: [{ given: 'Ivy' }] },
  }

  it('posts the changes and returns the new versions', async () => {
    const saved = { treeVersion: 8, records: [{ type: 'person', id: PERSON, version: 1 }] }
    const fetchFn = fakeFetch(Response.json(saved))
    expect(await createApi(fetchFn).saveChanges('token-1', TREE, [change])).toEqual(saved)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/changes`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ changes: [change] }))
    expect(init.headers).toEqual({
      Authorization: 'Bearer token-1',
      'Content-Type': 'application/json',
    })
  })

  it("fails with the API's error code, such as a tree busy with an import", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'import_in_progress' }, { status: 409 }))
    const error: unknown = await createApi(fetchFn)
      .saveChanges('token-1', TREE, [change])
      .catch((caught: unknown) => caught)
    expect((error as ApiError).status).toBe(409)
    expect((error as ApiError).code).toBe('import_in_progress')
  })
})

describe('possible duplicates (#201)', () => {
  const [ADA, AGAIN] = [
    '33333333-3333-4333-8333-333333333331',
    '33333333-3333-4333-8333-333333333332',
  ] as const
  const pair = { a: ADA, b: AGAIN, score: 80, band: 'likely', reasons: ['same_name'] }

  it('lists the pairs', async () => {
    const answer = { treeVersion: 3, pairs: [pair], total: 1 }
    const fetchFn = fakeFetch(Response.json(answer))
    expect(await createApi(fetchFn).fetchDuplicates('token-1', TREE)).toEqual(answer)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/duplicates`)
    expect(init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  it('refuses an answer with a reason it has no words for', async () => {
    const pairs = [{ ...pair, reasons: ['same_shoes'] }]
    const fetchFn = fakeFetch(Response.json({ treeVersion: 3, pairs, total: 1 }))
    await expect(createApi(fetchFn).fetchDuplicates('token-1', TREE)).rejects.toThrow(
      /unexpected response/,
    )
  })

  it('marks two people as not the same person', async () => {
    const fetchFn = fakeFetch(Response.json({ people: [ADA, AGAIN] }))
    await createApi(fetchFn).markDistinct('token-1', TREE, [ADA, AGAIN])
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/distinct-people`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ people: [ADA, AGAIN] }))
  })

  it("fails with the API's error code, such as a tree busy with an import", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'import_in_progress' }, { status: 409 }))
    const error: unknown = await createApi(fetchFn)
      .markDistinct('token-1', TREE, [ADA, AGAIN])
      .catch((caught: unknown) => caught)
    expect((error as ApiError).code).toBe('import_in_progress')
  })
})

describe('putting things back (#198)', () => {
  const PERSON = '33333333-3333-4333-8333-333333333331'
  const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
  const change: Change = { action: 'delete', type: 'person', id: PERSON, version: 1 }

  it('posts what the changes undo with them', async () => {
    const fetchFn = fakeFetch(Response.json({ treeVersion: 8, entryId: ENTRY, records: [] }))
    const about = { kind: 'undo' as const, entryId: ENTRY }
    await createApi(fetchFn).saveChanges('token-1', TREE, [change], about)
    expect(requestOf(fetchFn).init.body).toBe(JSON.stringify({ changes: [change], about }))
  })

  it('fails a conflict with the records that stopped it', async () => {
    const conflicts = [{ type: 'person', id: PERSON, reason: 'changed', currentVersion: 2 }]
    const fetchFn = fakeFetch(Response.json({ error: 'conflict', conflicts }, { status: 409 }))
    const error: unknown = await createApi(fetchFn)
      .saveChanges('token-1', TREE, [change])
      .catch((caught: unknown) => caught)
    expect((error as ApiError).code).toBe('conflict')
    expect((error as ApiError).conflicts).toEqual(conflicts)
  })

  it("reads a source's history, for one no longer in the tree", async () => {
    const fetchFn = fakeFetch(Response.json({ changes: [] }))
    expect(await createApi(fetchFn).fetchSourceHistory('token-1', TREE, PERSON)).toEqual({
      changes: [],
    })
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/sources/${PERSON}/history`)
  })
})

describe('removeRecordHistory', () => {
  const ID = '33333333-3333-4333-8333-333333333331'

  it.each([
    ['person', 'people'],
    ['family', 'families'],
    ['source', 'sources'],
  ] as const)("deletes a %s's history", async (type, collection) => {
    const fetchFn = fakeFetch(new Response(null, { status: 204 }))
    await createApi(fetchFn).removeRecordHistory('token-1', TREE, type, ID)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/${collection}/${ID}/history`)
    expect(init.method).toBe('DELETE')
  })
})

describe('tree IDs in paths', () => {
  it('are encoded, so an odd ID cannot reach another route', async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'not_found' }, { status: 404 }))
    await createApi(fetchFn)
      .startExport('token-1', '../me')
      .catch(() => undefined)
    expect(requestOf(fetchFn).url).toBe('/api/trees/..%2Fme/exports')
  })
})

describe('members (#119)', () => {
  const MEMBER = {
    userId: 'user-2',
    email: 'birch@example.com',
    role: 'editor',
    status: 'invited',
    invitedAt: '2026-12-27T10:00:00.000Z',
  }

  it("lists the tree's members", async () => {
    const fetchFn = fakeFetch(Response.json({ members: [MEMBER] }))
    expect(await createApi(fetchFn).fetchMembers('token-1', TREE)).toEqual([MEMBER])
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/members`)
  })

  it('invites by email with a role, and returns the new member', async () => {
    const fetchFn = fakeFetch(Response.json(MEMBER, { status: 201 }))
    const invite = { email: 'birch@example.com', role: 'editor' } as const
    expect(await createApi(fetchFn).inviteMember('token-1', TREE, invite)).toEqual(MEMBER)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/invitations`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"email":"birch@example.com","role":"editor"}')
  })

  it("fails with the API's error code, such as email_failed", async () => {
    const fetchFn = fakeFetch(
      Response.json({ error: 'email_failed', member: MEMBER }, { status: 502 }),
    )
    const error: unknown = await createApi(fetchFn)
      .inviteMember('token-1', TREE, { email: 'birch@example.com', role: 'editor' })
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ status: 502, code: 'email_failed' })
  })

  it('sends an invitation again', async () => {
    const fetchFn = fakeFetch(Response.json(MEMBER))
    expect(await createApi(fetchFn).resendInvitation('token-1', TREE, 'user/2')).toEqual(MEMBER)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/members/user%2F2/invitation`)
    expect(init.method).toBe('POST')
  })

  it("puts a member's new role, and returns them", async () => {
    const changed = { ...MEMBER, role: 'viewer' }
    const fetchFn = fakeFetch(Response.json(changed))
    expect(await createApi(fetchFn).changeRole('token-1', TREE, 'user-2', 'viewer')).toEqual(
      changed,
    )
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/members/user-2/role`)
    expect(init.method).toBe('PUT')
    expect(init.body).toBe('{"role":"viewer"}')
  })

  it('removes a member, and leaves a tree, each answered with no content', async () => {
    const fetchFn = fakeFetch(
      new Response(null, { status: 204 }),
      new Response(null, { status: 204 }),
    )
    const api = createApi(fetchFn)
    await api.removeMember('token-1', TREE, 'user-2')
    await api.leaveTree('token-1', TREE)
    expect(requestOf(fetchFn, 0).url).toBe(`/api/trees/${TREE}/members/user-2`)
    expect(requestOf(fetchFn, 0).init.method).toBe('DELETE')
    expect(requestOf(fetchFn, 1).url).toBe(`/api/trees/${TREE}/membership`)
    expect(requestOf(fetchFn, 1).init.method).toBe('DELETE')
    expect(requestOf(fetchFn, 1).init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  it("fails a removal with the API's error code, such as last_owner", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'last_owner' }, { status: 409 }))
    const error: unknown = await createApi(fetchFn)
      .leaveTree('token-1', TREE)
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ status: 409, code: 'last_owner' })
  })
})

describe('renameTree (#120)', () => {
  it('puts the new name and returns the tree with it', async () => {
    const renamed = { treeId: TREE, name: 'Quince family' }
    const fetchFn = fakeFetch(Response.json(renamed))
    expect(await createApi(fetchFn).renameTree('token-1', TREE, 'Quince family')).toEqual(renamed)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/name`)
    expect(init.method).toBe('PUT')
    expect(init.body).toBe('{"name":"Quince family"}')
  })

  it("fails with the API's error code, such as a tree busy with an import", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'import_in_progress' }, { status: 409 }))
    const error: unknown = await createApi(fetchFn)
      .renameTree('token-1', TREE, 'Quince family')
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ status: 409, code: 'import_in_progress' })
  })
})

describe('setDisplayName (#171)', () => {
  it('puts the name as typed and returns it as stored', async () => {
    const fetchFn = fakeFetch(Response.json({ name: 'Hazel Brightwater' }))
    expect(await createApi(fetchFn).setDisplayName('token-1', ' Hazel Brightwater ')).toEqual({
      name: 'Hazel Brightwater',
    })
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe('/api/me/name')
    expect(init.method).toBe('PUT')
    expect(init.body).toBe('{"name":" Hazel Brightwater "}')
  })

  it('returns null once an empty name clears it', async () => {
    const fetchFn = fakeFetch(Response.json({ name: null }))
    expect(await createApi(fetchFn).setDisplayName('token-1', '')).toEqual({ name: null })
  })
})

describe('deleting your own account (#121)', () => {
  it('fetches what deleting the account would do', async () => {
    const plan = { treesToLeave: ['t1'], treesToDelete: ['t2'], lastOwnerOf: [] }
    const fetchFn = fakeFetch(Response.json(plan))
    expect(await createApi(fetchFn).fetchAccountDeletion('token-1')).toEqual(plan)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe('/api/me/deletion')
    expect(init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  it('deletes the account with the names typed for the trees that go with it', async () => {
    const fetchFn = fakeFetch(new Response(null, { status: 204 }))
    await expect(
      createApi(fetchFn).deleteAccount('token-1', [{ treeId: 't2', name: 'Hazel family' }]),
    ).resolves.toBeUndefined()
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe('/api/me/deletion')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"trees":[{"treeId":"t2","name":"Hazel family"}]}')
  })

  it("fails with the API's error code, such as last_owner", async () => {
    const fetchFn = fakeFetch(
      Response.json({ error: 'last_owner', trees: ['t1'] }, { status: 409 }),
    )
    const error: unknown = await createApi(fetchFn)
      .deleteAccount('token-1', [])
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ status: 409, code: 'last_owner' })
  })
})

describe('the admin (#125)', () => {
  const USER = {
    userId: 'user-2',
    email: 'birch@example.com',
    status: 'joined',
    createdAt: '2026-12-27T10:00:00.000Z',
    memberships: [{ treeId: TREE, treeName: 'Ash Family', role: 'editor' }],
  }
  const ADMIN_TREE = {
    treeId: TREE,
    name: 'Ash Family',
    createdAt: '2026-12-27T10:00:00.000Z',
    memberCount: 1,
    owners: [{ userId: 'user-1', email: 'ash@example.com' }],
  }
  const MEMBER = { userId: 'user-2', email: 'birch@example.com', role: 'editor', status: 'joined' }

  it('lists a page of accounts, and asks for the next with its cursor', async () => {
    const fetchFn = fakeFetch(
      Response.json({ users: [USER], nextCursor: 'next+page/1=' }),
      Response.json({ users: [] }),
    )
    const api = createApi(fetchFn)
    expect(await api.fetchAdminUsers('token-1')).toEqual({
      users: [USER],
      nextCursor: 'next+page/1=',
    })
    expect(await api.fetchAdminUsers('token-1', 'next+page/1=')).toEqual({ users: [] })
    expect(requestOf(fetchFn, 0).url).toBe('/api/admin/users')
    expect(requestOf(fetchFn, 1).url).toBe('/api/admin/users?cursor=next%2Bpage%2F1%3D')
    expect(requestOf(fetchFn, 0).init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  it('reads one account, with its ID encoded', async () => {
    const fetchFn = fakeFetch(Response.json(USER))
    expect(await createApi(fetchFn).fetchAdminUser('token-1', 'user/2')).toEqual(USER)
    expect(requestOf(fetchFn).url).toBe('/api/admin/users/user%2F2')
  })

  it('lists a page of trees, and reads one tree with its members', async () => {
    const fetchFn = fakeFetch(
      Response.json({ trees: [ADMIN_TREE], nextCursor: 'abc' }),
      Response.json({ trees: [] }),
      Response.json({ ...ADMIN_TREE, members: [MEMBER] }),
    )
    const api = createApi(fetchFn)
    expect(await api.fetchAdminTrees('token-1')).toEqual({ trees: [ADMIN_TREE], nextCursor: 'abc' })
    expect(await api.fetchAdminTrees('token-1', 'abc')).toEqual({ trees: [] })
    expect(await api.fetchAdminTree('token-1', TREE)).toEqual({ ...ADMIN_TREE, members: [MEMBER] })
    expect(requestOf(fetchFn, 0).url).toBe('/api/admin/trees')
    expect(requestOf(fetchFn, 1).url).toBe('/api/admin/trees?cursor=abc')
    expect(requestOf(fetchFn, 2).url).toBe(`/api/admin/trees/${TREE}`)
  })

  it('creates a tree for an owner by email', async () => {
    const fetchFn = fakeFetch(Response.json(ADMIN_TREE, { status: 201 }))
    const request = { name: 'Ash Family', ownerEmail: 'ash@example.com' }
    expect(await createApi(fetchFn).createAdminTree('token-1', request)).toEqual(ADMIN_TREE)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe('/api/admin/trees')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"name":"Ash Family","ownerEmail":"ash@example.com"}')
  })

  it("fails creating a tree with the API's error code, such as tree_limit", async () => {
    const fetchFn = fakeFetch(Response.json({ error: 'tree_limit' }, { status: 409 }))
    const error: unknown = await createApi(fetchFn)
      .createAdminTree('token-1', { name: 'Ash Family', ownerEmail: 'ash@example.com' })
      .catch((caught: unknown) => caught)
    expect(error).toMatchObject({ status: 409, code: 'tree_limit' })
  })

  it("turns an account's sign-in off or on, and returns the account", async () => {
    const off = { ...USER, status: 'sign_in_off' }
    const fetchFn = fakeFetch(Response.json(off))
    expect(await createApi(fetchFn).setSignIn('token-1', 'user-2', false)).toEqual(off)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe('/api/admin/users/user-2/sign-in')
    expect(init.method).toBe('PUT')
    expect(init.body).toBe('{"enabled":false}')
  })

  it('reads what deleting an account would do, then deletes it with the typed tree names', async () => {
    const plan = { treesToLeave: [TREE], treesToDelete: ['tree-b'], lastOwnerOf: [] }
    const fetchFn = fakeFetch(Response.json(plan), new Response(null, { status: 204 }))
    const api = createApi(fetchFn)
    expect(await api.fetchUserDeletion('token-1', 'user-2')).toEqual(plan)
    await api.deleteUser('token-1', 'user-2', [{ treeId: 'tree-b', name: 'Birch Family' }])
    expect(requestOf(fetchFn, 0).url).toBe('/api/admin/users/user-2/deletion')
    const { url, init } = requestOf(fetchFn, 1)
    expect(url).toBe('/api/admin/users/user-2/deletion')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"trees":[{"treeId":"tree-b","name":"Birch Family"}]}')
  })

  it('starts deleting any tree, confirmed with its typed name', async () => {
    const job = { id: JOB, state: 'running', startedAt: '2026-12-26T10:00:00.000Z' }
    const fetchFn = fakeFetch(Response.json(job, { status: 202 }))
    expect(await createApi(fetchFn).startAdminTreeDeletion('token-1', TREE, 'Ash Family')).toEqual(
      job,
    )
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/admin/trees/${TREE}/deletions`)
    expect(init.method).toBe('POST')
    expect(init.body).toBe('{"confirm":"Ash Family"}')
  })

  it("changes any tree's members through the admin's routes", async () => {
    const fetchFn = fakeFetch(
      Response.json(MEMBER, { status: 201 }),
      Response.json(MEMBER),
      Response.json(MEMBER),
      new Response(null, { status: 204 }),
    )
    const api = createApi(fetchFn)
    const invite = { email: 'birch@example.com', role: 'editor' } as const
    await api.inviteMember('token-1', TREE, invite, 'admin')
    await api.resendInvitation('token-1', TREE, 'user-2', 'admin')
    await api.changeRole('token-1', TREE, 'user-2', 'editor', 'admin')
    await api.removeMember('token-1', TREE, 'user-2', 'admin')
    const base = `/api/admin/trees/${TREE}`
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([
      `${base}/invitations`,
      `${base}/members/user-2/invitation`,
      `${base}/members/user-2/role`,
      `${base}/members/user-2`,
    ])
  })
})

describe('the history (#197)', () => {
  const ENTRY = '0190a1b2-c3d4-7e5f-8a6b-7c8d9e0f1a2b'
  const entry = {
    entryId: ENTRY,
    at: '2026-12-30T10:00:00.000Z',
    kind: 'download',
    by: { kind: 'member', you: true },
  }

  it('lists a page of entries, and the next page with the cursor it gave', async () => {
    const fetchFn = fakeFetch(
      Response.json({ entries: [entry], nextCursor: 'next+page/1=' }),
      Response.json({ entries: [] }),
    )
    const api = createApi(fetchFn)
    expect(await api.fetchHistory('token-1', TREE)).toEqual({
      entries: [entry],
      nextCursor: 'next+page/1=',
    })
    expect(await api.fetchHistory('token-1', TREE, 'next+page/1=')).toEqual({ entries: [] })
    expect(requestOf(fetchFn, 0).url).toBe(`/api/trees/${TREE}/history`)
    expect(requestOf(fetchFn, 1).url).toBe(`/api/trees/${TREE}/history?cursor=next%2Bpage%2F1%3D`)
    expect(requestOf(fetchFn, 0).init.headers).toEqual({ Authorization: 'Bearer token-1' })
  })

  it('reads one entry with its copies', async () => {
    const fetchFn = fakeFetch(Response.json({ ...entry, copies: [] }))
    expect(await createApi(fetchFn).fetchHistoryEntry('token-1', TREE, ENTRY)).toEqual({
      ...entry,
      copies: [],
    })
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/history/${ENTRY}`)
  })

  it("lists a page of a person's changes, and the next page with the cursor it gave (#214)", async () => {
    const PERSON = '33333333-3333-4333-8333-333333333331'
    const change = {
      entry: {
        entryId: ENTRY,
        at: '2026-12-30T10:00:00.000Z',
        kind: 'edit',
        by: { kind: 'member', you: true },
        treeVersion: 3,
        records: [{ type: 'person', id: PERSON, action: 'delete', version: 2 }],
      },
      before: { id: PERSON, sex: 'unknown', names: [], version: 2 },
    }
    const fetchFn = fakeFetch(
      Response.json({ changes: [change], nextCursor: 'next+page/1=' }),
      Response.json({ changes: [] }),
    )
    const api = createApi(fetchFn)
    expect(await api.fetchPersonHistory('token-1', TREE, PERSON)).toEqual({
      changes: [change],
      nextCursor: 'next+page/1=',
    })
    expect(await api.fetchPersonHistory('token-1', TREE, PERSON, 'next+page/1=')).toEqual({
      changes: [],
    })
    expect(requestOf(fetchFn, 0).url).toBe(`/api/trees/${TREE}/people/${PERSON}/history`)
    expect(requestOf(fetchFn, 1).url).toBe(
      `/api/trees/${TREE}/people/${PERSON}/history?cursor=next%2Bpage%2F1%3D`,
    )
  })

  it('refuses an answer that is not an entry', async () => {
    const fetchFn = fakeFetch(Response.json({ ...entry, kind: 'something_else', copies: [] }))
    await expect(createApi(fetchFn).fetchHistoryEntry('token-1', TREE, ENTRY)).rejects.toThrow()
  })
})

describe('photos and documents', () => {
  const FILE = '33333333-3333-4333-8333-333333333333'
  const link = { url: 'https://media.example.com/', fields: { key: 'k' } }

  it('asks for links to upload a file', async () => {
    const answer = {
      fileId: FILE,
      uploads: { original: link, preview: link, small: link },
      expiresAt: '2026-12-31T10:15:00.000Z',
    }
    const fetchFn = fakeFetch(Response.json(answer, { status: 201 }))
    const request = { format: 'jpeg', sizes: { original: 9, preview: 5, small: 3 } } as const
    expect(await createApi(fetchFn).startFileUpload('token-1', TREE, request)).toEqual(answer)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/files`)
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual(request)
  })

  it("gives the tree's photos and documents, asking whether a copy is still current", async () => {
    const list = {
      treeVersion: 4,
      media: [{ id: JOB, fileId: FILE, format: 'pdf' as const, size: 9, people: [JOB] }],
    }
    const fetchFn = fakeFetch(Response.json(list))
    expect(await createApi(fetchFn).fetchMedia('token-1', TREE)).toEqual(list)
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/media`)

    const unchanged = fakeFetch(new Response(null, { status: 304 }))
    expect(await createApi(unchanged).fetchMedia('token-1', TREE, list)).toBe(list)
    expect(requestOf(unchanged).init.headers).toMatchObject({ 'If-None-Match': 'W/"4"' })
  })

  it('gives the whole record of one photo or document', async () => {
    const record = { id: JOB, fileId: FILE, format: 'pdf' as const, size: 9, version: 2 }
    const fetchFn = fakeFetch(Response.json(record))
    expect(await createApi(fetchFn).fetchMediaRecord('token-1', TREE, JOB)).toEqual(record)
    expect(requestOf(fetchFn).url).toBe(`/api/trees/${TREE}/media/${JOB}`)
  })

  it('downloads a file from storage with its link, without the access token', async () => {
    const fetchFn = fakeFetch(new Response('photo'), new Response(null, { status: 403 }))
    const api = createApi(fetchFn)
    expect(await (await api.downloadFile('https://media.example.com/a')).text()).toBe('photo')
    expect(fetchFn.mock.calls[0]).toEqual(['https://media.example.com/a'])
    await expect(api.downloadFile('https://media.example.com/a')).rejects.toMatchObject({
      status: 403,
    })
  })

  it('asks for links to view files', async () => {
    const files = [{ fileId: FILE, version: 'small' as const }]
    const answer = {
      links: [{ ...files[0], url: 'https://media.example.com/small' }],
      expiresAt: '2026-12-31T10:15:00.000Z',
    }
    const fetchFn = fakeFetch(Response.json(answer))
    expect(await createApi(fetchFn).fetchFileLinks('token-1', TREE, files)).toEqual(answer)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/file-links`)
    expect(JSON.parse(init.body as string)).toEqual({ files })
  })

  describe('sending a file with its progress', () => {
    /** Stands in for XMLHttpRequest, which alone says how much of a file has been sent. */
    class FakeRequest extends EventTarget {
      upload = new EventTarget()
      status = 0
      opened: string[] = []
      form: FormData | undefined
      open(...opened: string[]) {
        this.opened = opened
      }
      send(form: FormData) {
        this.form = form
      }
      progress(loaded: number) {
        const lengthComputable = true
        const event = new ProgressEvent('progress', { lengthComputable, loaded, total: 1009 })
        this.upload.dispatchEvent(event)
      }
      finish(status: number) {
        this.status = status
        this.dispatchEvent(new Event('load'))
      }
    }

    function sending() {
      const request = new FakeRequest()
      const onProgress = vi.fn<(sent: number) => void>()
      const api = createApi(vi.fn(), () => request as unknown as XMLHttpRequest)
      const done = api.uploadToStorage(link, new Blob(['123456789']), onProgress)
      return { request, onProgress, done }
    }

    it('says how many of its bytes have been sent, without the access token', async () => {
      const { request, onProgress, done } = sending()
      expect(request.opened).toEqual(['POST', link.url])
      expect([...(request.form?.keys() ?? [])]).toEqual(['key', 'file'])
      // The form's own bytes come first, and aren't the file's.
      request.progress(500)
      request.progress(1009)
      request.finish(204)
      await done
      expect(onProgress.mock.calls.flat().at(-1)).toBe(9)
      expect(Math.max(...onProgress.mock.calls.flat())).toBe(9)
    })

    it('fails with the status, or 0 when the connection is lost', async () => {
      const refused = sending()
      refused.request.finish(403)
      await expect(refused.done).rejects.toMatchObject({ status: 403 })
      const lost = sending()
      lost.request.dispatchEvent(new Event('error'))
      await expect(lost.done).rejects.toMatchObject({ status: 0 })
    })
  })

  it('has an uploaded file checked, with why when it is refused', async () => {
    const file = { fileId: FILE, format: 'jpeg', size: 9 }
    const fetchFn = fakeFetch(Response.json(file))
    expect(await createApi(fetchFn).checkFile('token-1', TREE, FILE)).toEqual(file)
    const { url, init } = requestOf(fetchFn)
    expect(url).toBe(`/api/trees/${TREE}/files/${FILE}/check`)
    expect(init.method).toBe('POST')

    const refused = fakeFetch(
      Response.json({ error: 'file_refused', reason: 'hidden_details' }, { status: 422 }),
    )
    await expect(createApi(refused).checkFile('token-1', TREE, FILE)).rejects.toMatchObject({
      status: 422,
      code: 'file_refused',
    })
  })
})
