-- Durable sparse index for cancellation tombstones. Safe to replay.
CREATE INDEX IF NOT EXISTS {{TABLE_PREFIX}}feedback_canceled_idx
ON {{TABLE_PREFIX}}feedback(id)
WHERE summary='__feedback_canceled__';
