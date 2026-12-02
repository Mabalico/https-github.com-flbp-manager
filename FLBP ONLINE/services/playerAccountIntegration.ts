import type { PlayerAccountAdminRow } from './playerAppService';
import { buildPlayerAccountAliasTargetProfilePayload } from './playerAccountAliasSuggestions';
import { normalizeBirthDateInput, resolvePlayerKey } from './playerIdentity';
import type { AppState } from './storageService';

type Account = Pick<PlayerAccountAdminRow, 'id' | 'linkedPlayerName' | 'birthDate' | 'canonicalPlayerId'>;

export function accountGroupId(state: AppState, row: Account) {
  const key = resolvePlayerKey(state, row.canonicalPlayerId?.trim() || '');
  return key ? `canonical:${key}` : `account:${row.id}`;
}

export function planAccountIntegration<T extends Account>(state: AppState, primary: T, candidate: T) {
  const profile = (row: Account) => buildPlayerAccountAliasTargetProfilePayload(
    row.linkedPlayerName?.trim() || '', row.birthDate || undefined
  );
  const primaryProfile = profile(primary);
  const otherProfile = profile(candidate);
  const target = primaryProfile.firstName && primaryProfile.lastName && primaryProfile.birthDate
    ? primaryProfile : otherProfile.firstName && otherProfile.lastName && otherProfile.birthDate
      ? otherProfile : primaryProfile;
  const canonicalPlayerId = resolvePlayerKey(state, primary.canonicalPlayerId?.trim() || target.canonicalPlayerId);
  const missing = !target.firstName || !target.lastName ? 'data_accounts_merge_need_name'
    : !target.birthDate ? 'player_register_alias_birthdate_missing'
    : !canonicalPlayerId ? 'data_accounts_profile_missing' : null;
  const changes = [primary, candidate].filter(row =>
    row.linkedPlayerName?.trim() !== target.canonicalPlayerName
    || normalizeBirthDateInput(row.birthDate || undefined) !== target.birthDate
    || resolvePlayerKey(state, row.canonicalPlayerId?.trim() || '') !== canonicalPlayerId
  );
  return { target: { ...target, canonicalPlayerId }, changes, missing };
}
