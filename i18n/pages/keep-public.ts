import type { Shape } from '@/i18n/format';

/**
 * The warning before a bounty winner leaves the public (docs/design/bounties.md
 * §11; mock-up v47's keepPubDlg): making it private, unpublishing it or
 * deleting it inside the keep-public period.
 */
export const zh = {
  title: '把「{ree}」设为私有？',
  titleDelete: '删除「{ree}」？',
  titleUnpublish: '取消发布「{ree}」？',
  titleMany: '把选中的 Ree 设为私有？',
  won: '它在 {date} 拿了悬赏「{bounty}」的奖励。',
  body: '领奖后要保持公开到 {until}（{days} 天）。现在设为私有或删除：奖励 {reward} credits 不追回，但你的账号以后不能再参加悬赏。',
  left: '还要公开',
  leftValue: '{days} 天里还剩 {left} 天',
  deleting: '删除也一样',
  deletingValue: '同样不追回，同样不能再参加悬赏',
  keep: '保持公开',
  goPrivate: '仍然设为私有',
  goDelete: '仍然删除',
  goUnpublish: '仍然取消发布',
};

export const en: Shape<typeof zh> = {
  title: 'Make “{ree}” private?',
  titleDelete: 'Delete “{ree}”?',
  titleUnpublish: 'Unpublish “{ree}”?',
  titleMany: 'Make the selected Rees private?',
  won: 'It won the “{bounty}” bounty on {date}.',
  body: 'It has to stay public until {until} ({days} days). Making it private or deleting it now won’t claw back the {reward}-credit reward, but your account can’t enter bounties again.',
  left: 'Still to go',
  leftValue: '{left} of {days} days',
  deleting: 'Deleting',
  deletingValue: 'Same: no clawback, no more bounties',
  keep: 'Keep it public',
  goPrivate: 'Make private anyway',
  goDelete: 'Delete anyway',
  goUnpublish: 'Unpublish anyway',
};
