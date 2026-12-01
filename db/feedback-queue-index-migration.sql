-- Durable queue index for status-filtered FIFO reads. Safe to replay.
CREATE INDEX IF NOT EXISTS {{TABLE_PREFIX}}feedback_queue_idx
ON {{TABLE_PREFIX}}feedback(status, id);
