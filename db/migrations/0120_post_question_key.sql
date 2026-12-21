-- 0120_post_question_key: an index to find the posts that ask one question. Several public posts can
-- ask the very same question; one of them is the page search engines index, and the others name it as
-- their canonical (lib/services/posts.ts `primaryPostId`). The key is the question without case, with
-- runs of whitespace as one space and no closing punctuation, as an md5 (a question may be longer than
-- a btree entry). The expression is db/schema.ts `postQuestionKey`, character for character. Only adds
-- an index: the version already running neither needs nor notices it. Can run again.
CREATE INDEX IF NOT EXISTS "post_question_key_idx" ON "post" USING btree ("lang",md5(lower(regexp_replace(regexp_replace(btrim("question"), '[[:space:]]+', ' ', 'g'), '[[:space:]?？!！.。…]+$', ''))));
