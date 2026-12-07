-- Two more self-test error codes (docs/design/self-test.md §8.2): the model replied, every time, but not readably. Only widens the check; each statement holds run on its own.
ALTER TABLE "ree_self_test" DROP CONSTRAINT IF EXISTS "ree_self_test_error_check";--> statement-breakpoint
ALTER TABLE "ree_self_test" ADD CONSTRAINT "ree_self_test_error_check" CHECK ((error_code is null) = (status not in ('error', 'cancelled')) and (error_code is null or error_code in ('generation_failed', 'questions_unreadable', 'answer_failed', 'grade_failed', 'grade_unreadable', 'timeout', 'ree_gone'))) NOT VALID;
