-- ============================================================
-- Bài kiểm tra an toàn ReLoop 10 câu, đạt từ 8/10. Mọi bài nộp đều chuyển quản trị ReLoop:
-- đủ điểm thì duyệt, dưới mức thì từ chối kèm lý do, tài xế làm lại.
-- ============================================================
ALTER TABLE reloop.driver_program ADD COLUMN quiz_answers int[];
ALTER TABLE reloop.driver_program ADD COLUMN quiz_total int;
ALTER TABLE reloop.driver_program ADD COLUMN quiz_submitted_at timestamptz;
ALTER TABLE reloop.driver_program ADD COLUMN review_note text;
UPDATE reloop.config SET value = '8'::jsonb, updated_at = now() WHERE key = 'quiz_pass_score';
UPDATE reloop.driver_program SET quiz_total = 3 WHERE quiz_score IS NOT NULL AND quiz_total IS NULL;
