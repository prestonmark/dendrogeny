import {
  invitationRequestSchema,
  ROLES,
  type Member,
  type Role,
  type TreeSummary,
} from '@dendrogeny/domain'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type ReactNode, type SubmitEvent } from 'react'
import { Loading } from '../brand/Loading.tsx'
import { meKey, useMe } from '../shell/queries.ts'
import { LoadError, PageHeading, usePageTitle } from '../shell/page.tsx'
import { useServices, useSession } from '../shell/services.tsx'
import { useTree } from '../trees/tree-context.tsx'
import { Alert, Button, CARD, FIELD, LABEL, LINK, PILL, Status } from '../ui.tsx'
import {
  DIALOG,
  INVITATION_LIMIT,
  isCode,
  memberFailure,
  memberName,
  memberNameFirst,
  membersKey,
  ROLE_NAMES,
  type MemberContext,
  ROLE_WITH_ARTICLE,
  useMembers,
} from './members.ts'

/** A message after an action: next to the invite form, or above the list. */
interface Notice {
  where: 'invite' | 'list'
  kind: 'status' | 'alert'
  text: string
}

/** Shows a notice, or clears it with undefined. */
type Say = (notice: Notice | undefined) => void

const BAD_ADDRESS = 'Enter an email address, such as name@example.com.'
const SELECT = `${FIELD} sm:w-auto`
/** A row's buttons, full width and centered on a phone. */
const ROW_BUTTON = `${PILL} justify-center`

/**
 * A tree's members (#119): owners invite people, change roles, send invitations again and
 * remove members. Each action is one request; the list is read again after it (ADR 0010).
 */
export function MembersPage() {
  usePageTitle('Members')
  const { tree } = useTree()
  if (tree.role !== 'owner') {
    return (
      <>
        <PageHeading>Members</PageHeading>
        <p className="text-ink">Only the tree&apos;s owners can see and invite members.</p>
        <Link to="/trees/$treeId" params={{ treeId: tree.treeId }} className={`self-start ${LINK}`}>
          Back to the tree
        </Link>
      </>
    )
  }
  return <Members tree={tree} />
}

function Members({ tree }: { tree: TreeSummary }) {
  const members = useMembers(tree.treeId)
  const me = useMe()
  const context: MemberContext = {
    tree,
    scope: 'owner',
    queryKey: membersKey(tree.treeId),
    update: (queryClient, change) => {
      queryClient.setQueryData<Member[]>(membersKey(tree.treeId), (old) => old && change(old))
    },
    youId: me.data?.userId,
    linkToUser: false,
  }

  return (
    <>
      <PageHeading>Members</PageHeading>
      <ManageMembers
        context={context}
        members={members.data}
        waiting={
          members.isPending ? (
            <Loading>Loading the members…</Loading>
          ) : (
            <LoadError
              error={members.error}
              what="the members"
              onRetry={() => void members.refetch()}
            />
          )
        }
      />
    </>
  )
}

/**
 * Inviting and the list of members, each with their role, Resend invitation and Remove. Shared
 * by the Members page and the admin's page for a tree (#125), whose context says whose routes
 * the changes go through.
 */
export function ManageMembers({
  context,
  members,
  waiting,
}: {
  context: MemberContext
  /** The list, once loaded. */
  members: Member[] | undefined
  /** Shown in the list's place until then. */
  waiting?: ReactNode
}) {
  const [notice, setNotice] = useState<Notice>()
  const listHeadingId = useId()
  const listHeading = useRef<HTMLHeadingElement>(null)
  const { tree } = context

  return (
    <>
      <InviteForm context={context} notice={notice} say={setNotice} />
      <section aria-labelledby={listHeadingId} className="flex flex-col gap-3">
        <h2
          id={listHeadingId}
          ref={listHeading}
          tabIndex={-1}
          className="text-lg font-semibold text-ink focus-visible:outline-2 focus-visible:outline-focus"
        >
          {members
            ? `${String(members.length)} ${members.length === 1 ? 'member' : 'members'}`
            : 'Members'}
        </h2>
        <NoticeText notice={notice} where="list" />
        {members === undefined ? (
          waiting
        ) : (
          <ul aria-label={`Members of ${tree.name}`} className="flex flex-col gap-3">
            {members.map((member) => (
              <MemberRow
                key={member.userId}
                context={context}
                member={member}
                say={setNotice}
                // Their row goes, so focus moves to the list, where the notice is.
                onRemoved={() => listHeading.current?.focus()}
              />
            ))}
          </ul>
        )}
      </section>
    </>
  )
}

function NoticeText({ notice, where }: { notice: Notice | undefined; where: Notice['where'] }) {
  if (notice?.where !== where) return null
  return notice.kind === 'alert' ? <Alert>{notice.text}</Alert> : <Status>{notice.text}</Status>
}

function InviteForm({
  context,
  notice,
  say,
}: {
  context: MemberContext
  notice: Notice | undefined
  say: Say
}) {
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('viewer')
  const [fieldError, setFieldError] = useState<string>()
  const headingId = useId()
  const emailId = useId()
  const roleId = useId()
  const { tree, scope } = context
  const { treeId } = tree

  const invite = useMutation({
    mutationFn: (request: { email: string; role: Role }) =>
      scope === 'admin'
        ? api.inviteMember(user.accessToken, treeId, request, scope)
        : api.inviteMember(user.accessToken, treeId, request),
    onSuccess: (member) => {
      say({ where: 'invite', kind: 'status', text: `Invitation sent to ${memberName(member)}.` })
      setEmail('')
    },
    onError: (error, request) => {
      if (isCode(error, 'already_member')) {
        setFieldError("They're already a member of this tree.")
        return
      }
      say({
        where: 'invite',
        kind: 'alert',
        text: memberFailure(error, {
          codes: {
            member_limit: 'This tree has 100 members, the most it can have.',
            invitation_limit: INVITATION_LIMIT,
            email_failed: `${request.email} was added, but the invitation email couldn't be sent. Use Resend invitation to try again.`,
          },
          otherwise: "We couldn't send the invitation. Please try again.",
          scope,
        }),
      })
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: context.queryKey })
    },
  })

  function submit(event: SubmitEvent) {
    event.preventDefault()
    setFieldError(undefined)
    say(undefined)
    const parsed = invitationRequestSchema.safeParse({ email, role })
    if (!parsed.success) {
      setFieldError(BAD_ADDRESS)
      return
    }
    invite.mutate(parsed.data)
  }

  return (
    <section aria-labelledby={headingId} className={CARD}>
      <h2 id={headingId} className="text-lg font-semibold text-ink">
        Invite someone
      </h2>
      <form
        aria-labelledby={headingId}
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={emailId} className={LABEL}>
            Email address
          </label>
          <input
            id={emailId}
            type="email"
            autoComplete="off"
            spellCheck={false}
            value={email}
            aria-invalid={fieldError !== undefined || undefined}
            aria-describedby={fieldError !== undefined ? `${emailId}-error` : undefined}
            onChange={(event) => {
              setEmail(event.target.value)
              setFieldError(undefined)
            }}
            className={`${FIELD} sm:max-w-sm`}
          />
          {fieldError !== undefined && (
            <p id={`${emailId}-error`} className="text-sm font-semibold text-danger">
              {fieldError}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={roleId} className={LABEL}>
            Role
          </label>
          <select
            id={roleId}
            value={role}
            aria-describedby={`${roleId}-help`}
            onChange={(event) => {
              setRole(event.target.value as Role)
            }}
            className={`${FIELD} sm:max-w-sm`}
          >
            {ROLES.map((each) => (
              <option key={each} value={each}>
                {ROLE_NAMES[each]}
              </option>
            ))}
          </select>
          <p id={`${roleId}-help`} className="text-sm text-quiet">
            Viewers can look through the tree. Editors can also change it. Owners can also invite
            and remove members.
          </p>
        </div>
        <NoticeText notice={notice} where="invite" />
        <Button type="submit" disabled={invite.isPending}>
          {invite.isPending ? 'Sending…' : 'Send invitation'}
        </Button>
      </form>
    </section>
  )
}

function MemberRow({
  context,
  member,
  say,
  onRemoved,
}: {
  context: MemberContext
  member: Member
  say: Say
  onRemoved: () => void
}) {
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const [removing, setRemoving] = useState(false)
  const removeButton = useRef<HTMLButtonElement>(null)
  const roleId = useId()
  const { tree, scope } = context
  const { treeId } = tree
  const isYou = member.userId === context.youId
  const name = memberName(member)
  const reload = () => void queryClient.invalidateQueries({ queryKey: context.queryKey })
  // The owner's calls are made as before; the admin's name their routes.
  const admin = scope === 'admin' ? ([scope] as const) : ([] as const)

  const changeRole = useMutation({
    mutationFn: (role: Role) =>
      api.changeRole(user.accessToken, treeId, member.userId, role, ...admin),
    onSuccess: (changed) => {
      context.update(queryClient, (old) =>
        old.map((each) => (each.userId === changed.userId ? changed : each)),
      )
      say({
        where: 'list',
        kind: 'status',
        text: `${memberNameFirst(member)} is now ${ROLE_WITH_ARTICLE[changed.role]}.`,
      })
      // An owner who gives up being one no longer manages the tree.
      if (isYou) void queryClient.invalidateQueries({ queryKey: meKey })
    },
    onError: (error) => {
      if (isCode(error, 'not_found')) reload()
      say({
        where: 'list',
        kind: 'alert',
        text: memberFailure(error, {
          codes: {
            last_owner: `${tree.name} needs an owner. Make someone else an owner first.`,
            not_found: `${memberNameFirst(member)} is no longer a member.`,
          },
          otherwise: "We couldn't change their role. Please try again.",
          scope,
        }),
      })
    },
  })

  const resend = useMutation({
    mutationFn: () => api.resendInvitation(user.accessToken, treeId, member.userId, ...admin),
    onSuccess: () => {
      say({ where: 'list', kind: 'status', text: `Invitation sent to ${name} again.` })
    },
    onError: (error) => {
      if (isCode(error, 'already_joined') || isCode(error, 'not_found')) reload()
      say({
        where: 'list',
        kind: 'alert',
        text: memberFailure(error, {
          codes: {
            invitation_limit: INVITATION_LIMIT,
            email_failed: "The email couldn't be sent. Please try again.",
            already_joined: `${memberNameFirst(member)} has signed in already.`,
            not_found: `${memberNameFirst(member)} is no longer a member.`,
          },
          otherwise: "We couldn't send the invitation. Please try again.",
          scope,
        }),
      })
    },
  })

  return (
    <li className={`${CARD} sm:flex-row sm:flex-wrap sm:items-end sm:justify-between`}>
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-semibold break-words text-ink">
          {context.linkToUser ? (
            <Link to="/admin/users/$userId" params={{ userId: member.userId }} className={LINK}>
              {member.email ?? 'No email recorded'}
            </Link>
          ) : (
            (member.email ?? <span className="text-quiet">No email recorded</span>)
          )}
          {isYou && (
            <>
              {' '}
              <span className="font-normal text-quiet">(you)</span>
            </>
          )}
        </p>
        <p className="text-sm text-quiet">{member.status === 'invited' ? 'Invited' : 'Joined'}</p>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="flex flex-col gap-1">
          <label htmlFor={roleId} className={`text-sm ${LABEL}`}>
            Role<span className="sr-only"> for {name}</span>
          </label>
          <select
            id={roleId}
            value={changeRole.isPending ? changeRole.variables : member.role}
            disabled={changeRole.isPending}
            onChange={(event) => {
              changeRole.mutate(event.target.value as Role)
            }}
            className={SELECT}
          >
            {ROLES.map((each) => (
              <option key={each} value={each}>
                {ROLE_NAMES[each]}
              </option>
            ))}
          </select>
        </div>
        {member.status === 'invited' && (
          <button
            type="button"
            className={ROW_BUTTON}
            disabled={resend.isPending}
            onClick={() => {
              resend.mutate()
            }}
          >
            Resend invitation<span className="sr-only"> to {name}</span>
          </button>
        )}
        {!isYou && (
          <button
            ref={removeButton}
            type="button"
            className={ROW_BUTTON}
            onClick={() => {
              setRemoving(true)
            }}
          >
            Remove<span className="sr-only"> {name}</span>
          </button>
        )}
      </div>
      {removing && (
        <RemoveDialog
          context={context}
          member={member}
          say={say}
          onClose={(wasRemoved) => {
            setRemoving(false)
            if (wasRemoved) onRemoved()
            else removeButton.current?.focus()
          }}
        />
      )}
    </li>
  )
}

/** A native modal dialog saying what removing someone does, then removing them. */
function RemoveDialog({
  context,
  member,
  say,
  onClose,
}: {
  context: MemberContext
  member: Member
  say: Say
  /** Called as the dialog closes, saying whether they were removed. */
  onClose: (removed: boolean) => void
}) {
  const { api } = useServices()
  const { user } = useSession()
  const queryClient = useQueryClient()
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const [failure, setFailure] = useState<string>()
  const done = useRef(false)
  const { tree, scope } = context
  const { treeId } = tree
  const name = memberName(member)

  useEffect(() => {
    dialog.current?.showModal()
  }, [])

  const removed = () => {
    done.current = true
    say({ where: 'list', kind: 'status', text: `${memberNameFirst(member)} has been removed.` })
    context.update(queryClient, (old) => old.filter((each) => each.userId !== member.userId))
    void queryClient.invalidateQueries({ queryKey: context.queryKey })
    dialog.current?.close()
  }

  const remove = useMutation({
    mutationFn: () =>
      scope === 'admin'
        ? api.removeMember(user.accessToken, treeId, member.userId, scope)
        : api.removeMember(user.accessToken, treeId, member.userId),
    onMutate: () => {
      setFailure(undefined)
    },
    onSuccess: removed,
    onError: (error) => {
      // Removed already, by someone else.
      if (isCode(error, 'not_found')) {
        removed()
        return
      }
      setFailure(
        memberFailure(error, {
          codes: { last_owner: `${tree.name} needs an owner. Make someone else an owner first.` },
          otherwise: "We couldn't remove them. Please try again.",
          scope,
        }),
      )
    },
  })

  return (
    <dialog
      ref={dialog}
      aria-labelledby={headingId}
      onClose={() => {
        onClose(done.current)
      }}
      onCancel={(event) => {
        if (remove.isPending) event.preventDefault()
      }}
      className={DIALOG}
    >
      <div className="flex flex-col gap-4">
        <h2 id={headingId} className="text-xl font-semibold break-words">
          Remove {name} from {tree.name}?
        </h2>
        <p>
          They&apos;ll no longer see {tree.name} or anything in it. If they aren&apos;t a member of
          any other tree, their account is deleted too.
        </p>
        <p>An owner can invite them again later.</p>
        {failure !== undefined && <Alert>{failure}</Alert>}
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            variant="danger"
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate()
            }}
          >
            {remove.isPending ? 'Removing…' : `Remove ${name}`}
          </Button>
          <Button
            variant="secondary"
            disabled={remove.isPending}
            onClick={() => {
              dialog.current?.close()
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    </dialog>
  )
}
