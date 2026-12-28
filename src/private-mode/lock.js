// Advisory lock ordering private writes against access changes. The two-key form
// cannot collide with the single-key locks used elsewhere. Waiters queue in
// order, so a stream of writers cannot starve a revocation.
export const ACCESS_LOCK_SHARED = 'SELECT pg_advisory_xact_lock_shared(7007, 0)';
export const ACCESS_LOCK_EXCLUSIVE = 'SELECT pg_advisory_xact_lock(7007, 0)';

export function revoked() {
  return Object.assign(new Error('Private access is no longer valid'), { code: 'PRIVATE_ACCESS_REVOKED' });
}
