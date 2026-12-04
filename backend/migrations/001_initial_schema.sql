BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Logical document, independent of its uploaded PDF versions.
CREATE TABLE documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    document_type TEXT NOT NULL,
    current_version_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Every uploaded PDF gets an immutable version record.
CREATE TABLE document_versions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL CHECK (version_number > 0),
    original_filename TEXT NOT NULL,
    storage_path TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/pdf',
    file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0),
    file_sha256 TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'extracting', 'extracted', 'failed')),
    extracted_text TEXT,
    extraction_prompt TEXT,
    raw_llm_response JSONB,
    error_message TEXT,
    attempt_count INTEGER NOT NULL DEFAULT 0,
    extraction_started_at TIMESTAMPTZ,
    extraction_completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (document_id, version_number)
);

ALTER TABLE documents
ADD CONSTRAINT documents_current_version_fk
FOREIGN KEY (current_version_id)
REFERENCES document_versions(id)
ON DELETE SET NULL;

CREATE INDEX idx_document_versions_document
ON document_versions(document_id, version_number DESC);

CREATE INDEX idx_document_versions_status
ON document_versions(status);

-- One extraction result per field per document version.
CREATE TABLE extracted_values (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_version_id UUID NOT NULL
        REFERENCES document_versions(id) ON DELETE CASCADE,
    field_key TEXT NOT NULL,
    field_label TEXT NOT NULL,
    value JSONB,
    evidence_quote TEXT,
    evidence_valid BOOLEAN NOT NULL DEFAULT FALSE,
    gap_reason TEXT,
    evidence_fingerprint TEXT,
    review_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (review_status IN ('pending', 'approved', 'corrected', 'carried_over')),
    carried_over_from_id UUID REFERENCES extracted_values(id),
    previous_value JSONB,
    previous_evidence_quote TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (document_version_id, field_key)
);

CREATE INDEX idx_extracted_values_version
ON extracted_values(document_version_id);

CREATE INDEX idx_extracted_values_review
ON extracted_values(review_status);

-- Append-only history of human review decisions.
CREATE TABLE value_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    extracted_value_id UUID NOT NULL
        REFERENCES extracted_values(id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK (action IN ('approved', 'corrected')),
    original_value JSONB,
    corrected_value JSONB,
    reviewer TEXT NOT NULL DEFAULT 'user',
    comment TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_value_reviews_value
ON value_reviews(extracted_value_id, created_at DESC);

-- Durable job state. Redis is only the execution coordinator.
CREATE TABLE extraction_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    document_version_id UUID NOT NULL UNIQUE
        REFERENCES document_versions(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued', 'extracting', 'completed', 'failed')),
    attempt_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    started_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_extraction_jobs_recovery
ON extraction_jobs(status, updated_at);

-- Transactional outbox: DB commits before queue publication.
CREATE TABLE outbox_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_type TEXT NOT NULL,
    aggregate_id UUID NOT NULL,
    payload JSONB NOT NULL,
    published_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_outbox_unpublished
ON outbox_events(created_at)
WHERE published_at IS NULL;

COMMIT;
