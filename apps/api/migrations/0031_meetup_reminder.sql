-- T-110 会う前日・当日の知らせ（docs/specs/T-110-meetup-reminder.md の「データ」。Issue #380）
-- reminder_handled_at：予定の前の知らせを決めた時刻（ミリ秒）。参加者ごとの outbox（MeetupReminderDue）を積んだときと、
-- 知らせの時刻より後に決まったので積まないと決めたときに入れる。NULL の予定だけを定期処理が読む（1つの予定に1回だけ）。
-- 既存の行は NULL のまま（これからの予定は、知らせの時刻を過ぎていれば、当てたあとの最初の実行で知らせる）
ALTER TABLE meetups ADD COLUMN reminder_handled_at INTEGER;
