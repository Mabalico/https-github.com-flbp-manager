// In-memory catalog for the Admin account review browser test.
const rows = [
  ['a', 'alba', 'Prisma Alba', '2000-01-01', 'vecchia', 'google'],
  ['b', 'alba.due', 'Prisma Alba', '2000-01-01', 'prisma_alba_2000-01-01', 'in_app'],
  ['c', 'lea', 'Quarzo Lea', '2000-02-02', 'quarzo_lea_nd', 'google'],
  ['d', 'teo', 'Luna Teo', '2001-03-03', 'luna_teo_2001-03-03', 'in_app'],
].map(([user_id, username, linked_player_name, birth_date, canonical_player_id, primary_provider]) => ({
  user_id, email: username + '@example.test', linked_player_name, birth_date, canonical_player_id,
  primary_provider, providers: [primary_provider], has_profile: true,
}));
let pending = true;
export const pullAdminPlayerAccounts = async () => rows.map(row => ({ ...row }));
export const pullAdminUserRoles = async () => [];
export const pullAdminPlayerAccountMergeRequests = async () => pending ? [{
  id: 'richiesta', requester_user_id: 'a', requester_email: rows[0].email, candidate_player_id: rows[1].canonical_player_id,
  requester_last_name: 'Prisma', requester_first_name: 'Alba', requester_birth_date: '2000-01-01',
  candidate_player_name: 'Prisma Alba', status: 'pending', created_at: '2026-01-01T10:00:00Z',
}] : [];
export const setAdminPlayerAccountMergeRequestStatus = async () => { pending = false; };
export const pushAdminPlayerAppProfile = async (input: { userId: string; canonicalPlayerId: string; birthDate: string; canonicalPlayerName: string }) => {
  await new Promise(resolve => setTimeout(resolve, 200));
  const row = rows.find(item => item.user_id === input.userId)!;
  Object.assign(row, { canonical_player_id: input.canonicalPlayerId, birth_date: input.birthDate, linked_player_name: input.canonicalPlayerName });
};
const unexpected = () => { throw new Error('Unexpected account operation in fixture'); };
export { unexpected as deleteAdminPlayerAccount, unexpected as dispatchPlayerAliasAlert, unexpected as grantAdminPlayerAccount,
  unexpected as playerRequestPasswordReset, unexpected as revokeAdminPlayerAccount };
