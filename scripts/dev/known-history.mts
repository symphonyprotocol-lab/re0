/**
 * Applied migration rows that `npm run db:migrate` and `npm run dev` accept
 * although their text is not the file's text today. Production applied these
 * before the file changed, so every copy of its data has them.
 *
 * A row passes only when it matches an entry exactly: tag, `when` and full
 * hash. Any other difference still stops the command. Each entry names a
 * commit, and a file in it, whose text has the recorded hash. A test checks
 * that against git, and fails once an entry is no longer needed.
 *
 * Add an entry only after checking that the database's schema already
 * matches what today's file makes. `npm run db:deploy` never reads this: it
 * goes by `when` alone.
 */

export interface KnownHistory {
  /** The migration, as in db/migrations/meta/_journal.json. */
  tag: string;
  when: number;
  /** The sha256 recorded in drizzle.__drizzle_migrations. */
  hash: string;
  /** A commit, and the file in it, whose text has that hash. */
  commit: string;
  path: string;
  reason: string;
}

export const KNOWN_HISTORY: readonly KnownHistory[] = Object.freeze([
  {
    tag: '0049_anonymous_chat',
    when: 1794497163119,
    hash: '06da491726765bfb40520b77e3787bba76f8b01325a513b72d26f77b2baa124d',
    commit: '8568b7ea83ca6f68752ee5f99548de5588da8895',
    path: 'db/migrations/0049_anonymous_chat.sql',
    reason: 'Applied as first committed; e72ad3d7 then added anonymous_answer.share_visitor_id and anonymous_answer_share_idx, which production also has.',
  },
  {
    tag: '0067_chats_removal',
    when: 1795166894171,
    hash: 'f21335ad309191479af54fe0c71efd6f8c3eda3ae6cfeb5060d3ed62fa4ef738',
    commit: 'b0b96199a98529c7022b45882bbadb96f551a635',
    path: 'db/migrations/0067_chats_removal.sql',
    reason: 'Applied as first committed; 36fd5f2d changed only a comment.',
  },
  {
    tag: '0081_model_config_delete',
    when: 1795292400000,
    hash: '13430e6f63137e5ce2507d72449a732a0c27886bf9e14ffc716ba21485e83016',
    commit: 'd85f5c737c434f9c3aa47a7a6b3587fac949c922',
    path: 'db/migrations/0083_ree_travel_literature.sql',
    reason: 'Production recorded the travel and literature categories at this `when`, from a branch that numbered them 0081 before they became 0083. model_config.deleted_at and its check are in production too.',
  },
]);
