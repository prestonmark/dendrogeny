/**
 * Logs an admin action with the admin's user ID, the action and the tree and user IDs it
 * touched (ADR 0012): never emails or names.
 */
export function logAdminAction(
  adminId: string,
  action: string,
  ids: { treeId?: string; userId?: string },
): void {
  console.info(JSON.stringify({ level: 'info', event: 'admin_action', adminId, action, ...ids }))
}
