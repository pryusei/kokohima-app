-- T-41 学生向けの時間帯プリセット（docs/specs/T-41-student-presets.md「データ」）
-- 3つの時間帯の名前（決まった一覧の値）。今の行は既定値で「昼・夕方・夜」のまま
ALTER TABLE presets ADD COLUMN day_label TEXT NOT NULL DEFAULT 'day';
ALTER TABLE presets ADD COLUMN evening_label TEXT NOT NULL DEFAULT 'evening';
ALTER TABLE presets ADD COLUMN night_label TEXT NOT NULL DEFAULT 'night';
