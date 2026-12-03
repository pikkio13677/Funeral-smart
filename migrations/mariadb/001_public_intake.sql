-- MariaDB-only schema for the first isolated public-intake conversion slice.
-- Deliberately separate from PostgreSQL schema.sql; never run against production.
CREATE TABLE IF NOT EXISTS provider_applications (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  business_name VARCHAR(180) NOT NULL,
  vat_number VARCHAR(20) NOT NULL,
  city VARCHAR(100) NOT NULL,
  province VARCHAR(80) NOT NULL DEFAULT '',
  email VARCHAR(254) NOT NULL,
  phone VARCHAR(40) NOT NULL DEFAULT '',
  website TEXT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_provider_applications_vat_number (vat_number),
  CONSTRAINT chk_provider_applications_status
    CHECK (status IN ('pending', 'approved', 'rejected'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inquiries (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  city VARCHAR(100) NOT NULL,
  service_type VARCHAR(80) NOT NULL,
  destination_country VARCHAR(100) NULL,
  budget_euro INT NULL,
  notes VARCHAR(1500) NULL,
  contact_email VARCHAR(254) NULL,
  contact_phone VARCHAR(40) NULL,
  privacy_consent BOOLEAN NOT NULL DEFAULT FALSE,
  status VARCHAR(20) NOT NULL DEFAULT 'received',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_mariadb_inquiries_created_at (created_at),
  CONSTRAINT chk_mariadb_inquiries_budget CHECK (budget_euro IS NULL OR budget_euro > 0),
  CONSTRAINT chk_mariadb_inquiries_contact CHECK (contact_email IS NOT NULL OR contact_phone IS NOT NULL),
  CONSTRAINT chk_mariadb_inquiries_status CHECK (status IN ('received', 'reviewed', 'assigned', 'closed', 'deleted'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
