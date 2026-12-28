import { afterEach, describe, expect, it, vi } from 'vitest'
import { logAdminAction } from './log.ts'

// Every admin action is logged with the admin's user ID, the action and the IDs it touched,
// never emails or names (ADR 0012, #122).

afterEach(() => {
  vi.restoreAllMocks()
})

describe('logAdminAction', () => {
  it('logs the admin, the action and the IDs it touched, as one JSON line', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    logAdminAction('admin-1', 'member_removed', { treeId: 'tree-a', userId: 'user-2' })
    expect(info).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        level: 'info',
        event: 'admin_action',
        adminId: 'admin-1',
        action: 'member_removed',
        treeId: 'tree-a',
        userId: 'user-2',
      }),
    )
  })

  it('logs an action that touched no tree or user', () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    logAdminAction('admin-1', 'users_listed', {})
    expect(info).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({
        level: 'info',
        event: 'admin_action',
        adminId: 'admin-1',
        action: 'users_listed',
      }),
    )
  })
})
