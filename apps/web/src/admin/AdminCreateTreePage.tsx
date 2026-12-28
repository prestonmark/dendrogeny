import { adminTreeRequestSchema, MAX_TREE_NAME_LENGTH } from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type SubmitEvent } from 'react'
import { SitePage } from '../shell/Header.tsx'
import { PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { Alert, Button, FIELD, LABEL, LINK } from '../ui.tsx'
import { adminFailure, adminTreesKey, adminUsersKey } from './admin.ts'

type Field = 'name' | 'ownerEmail'

const BAD_ADDRESS = 'Enter an email address, such as name@example.com.'

/**
 * A tree for someone, new to the site or not, who is invited as its owner (#123, #125). The
 * admin isn't a member of it.
 */
export function AdminCreateTreePage() {
  usePageTitle('Create a tree')
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const id = useId()
  const [name, setName] = useState('')
  const [ownerEmail, setOwnerEmail] = useState('')
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({})
  const [failure, setFailure] = useState<string>()
  const fields = {
    name: useRef<HTMLInputElement>(null),
    ownerEmail: useRef<HTMLInputElement>(null),
  }
  const focusOn = useRef<Field>(undefined)

  useEffect(() => {
    const field = focusOn.current
    if (field === undefined) return
    focusOn.current = undefined
    fields[field].current?.focus()
  })

  const create = useMutation({
    mutationFn: (request: { name: string; ownerEmail: string }) =>
      api.createAdminTree(user.accessToken, request),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: async (tree, request) => {
      void queryClient.invalidateQueries({ queryKey: adminTreesKey })
      void queryClient.invalidateQueries({ queryKey: adminUsersKey })
      await navigate({
        to: '/admin/trees/$treeId',
        params: { treeId: tree.treeId },
        state: { createdTree: { name: tree.name, ownerEmail: request.ownerEmail } },
      })
    },
    onError: (error, request) => {
      void queryClient.invalidateQueries({ queryKey: adminTreesKey })
      setFailure(
        adminFailure(error, {
          codes: {
            tree_limit: `${request.ownerEmail} already owns 20 trees, the most anyone can. They can delete one to make room.`,
            email_failed: `${request.name} was created, but the invitation email couldn't be sent. Find it in the list of trees and use Resend invitation.`,
          },
          otherwise: "We couldn't create the tree. Please try again.",
        }),
      )
    },
  })

  function submit(event: SubmitEvent) {
    event.preventDefault()
    const parsed = adminTreeRequestSchema.safeParse({ name, ownerEmail })
    if (!parsed.success) {
      const found: Partial<Record<Field, string>> = {}
      for (const issue of parsed.error.issues) {
        const field = issue.path[0]
        if (field === 'name' && found.name === undefined) {
          found.name =
            name.trim() === ''
              ? 'Give the tree a name.'
              : `Keep the name to ${String(MAX_TREE_NAME_LENGTH)} characters or fewer.`
        }
        if (field === 'ownerEmail') found.ownerEmail = BAD_ADDRESS
      }
      setErrors(found)
      focusOn.current = found.name !== undefined ? 'name' : 'ownerEmail'
      return
    }
    setErrors({})
    create.mutate(parsed.data)
  }

  function field(
    key: Field,
    label: string,
    value: string,
    set: (value: string) => void,
    type: string,
  ) {
    const fieldId = `${id}-${key}`
    const error = errors[key]
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className={LABEL}>
          {label}
        </label>
        {error !== undefined && (
          <p id={`${fieldId}-error`} className="text-sm font-semibold text-danger">
            {error}
          </p>
        )}
        <input
          ref={fields[key]}
          id={fieldId}
          type={type}
          autoComplete="off"
          spellCheck={false}
          value={value}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={error !== undefined ? `${fieldId}-error` : undefined}
          onChange={(event) => {
            set(event.target.value)
            setErrors((old) => ({ ...old, [key]: undefined }))
          }}
          className={`${FIELD} sm:max-w-md ${error !== undefined ? 'border-danger' : ''}`}
        />
      </div>
    )
  }

  const toList = (
    <Link to="/admin/trees" className={`self-start ${LINK}`}>
      All trees
    </Link>
  )

  return (
    <SitePage>
      {toList}
      <PageHeading>Create a tree</PageHeading>
      <form noValidate onSubmit={submit} className="flex flex-col gap-4">
        <p className="text-quiet">
          The owner is invited by email. If they don&apos;t have an account yet, one is made for
          them. You won&apos;t be a member of the tree.
        </p>
        {field('name', 'Tree name', name, setName, 'text')}
        {field('ownerEmail', "Owner's email", ownerEmail, setOwnerEmail, 'email')}
        {failure !== undefined && <Alert>{failure}</Alert>}
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? 'Creating…' : 'Create the tree'}
        </Button>
      </form>
    </SitePage>
  )
}
