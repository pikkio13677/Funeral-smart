-- MariaDB marketplace schema. Apply only to disposable/staging databases.
-- Public inquiries and provider applications use numeric IDs from migration 001.
-- Provider and service identifiers are application-generated UUID strings.

CREATE TABLE IF NOT EXISTS service_types (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  code VARCHAR(80) NOT NULL,
  label VARCHAR(120) NOT NULL,
  description TEXT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INT NOT NULL DEFAULT 100,
  PRIMARY KEY (id),
  UNIQUE KEY uq_service_types_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO service_types (id, code, label, description, sort_order) VALUES
('10000000-0000-4000-8000-000000000001','burial','Sepoltura','Servizi funebri con sepoltura',10),
('10000000-0000-4000-8000-000000000002','cremation','Cremazione','Servizi funebri con cremazione',20),
('10000000-0000-4000-8000-000000000003','international-repatriation','Rimpatrio internazionale','Trasporto internazionale e pratiche correlate',30),
('10000000-0000-4000-8000-000000000004','assistance','Assistenza e orientamento','Supporto informativo per le famiglie',40);

CREATE TABLE IF NOT EXISTS providers (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  business_name VARCHAR(180) NOT NULL,
  vat_number VARCHAR(20) NOT NULL,
  city VARCHAR(100) NOT NULL,
  province VARCHAR(80) NULL,
  address TEXT NULL,
  email VARCHAR(254) NULL,
  phone VARCHAR(40) NULL,
  website TEXT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  verification_date DATETIME(3) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_providers_vat_number (vat_number),
  KEY idx_providers_city_status (city, status),
  CONSTRAINT chk_providers_status CHECK (status IN ('pending','verified','suspended','rejected')),
  CONSTRAINT chk_providers_verified_date CHECK (status <> 'verified' OR verification_date IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_services (
  provider_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  service_type_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (provider_id, service_type_id),
  CONSTRAINT fk_provider_services_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE,
  CONSTRAINT fk_provider_services_service FOREIGN KEY (service_type_id) REFERENCES service_types(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS price_lists (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  service_type_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(180) NOT NULL,
  total_euro DECIMAL(10,2) NULL,
  vat_included BOOLEAN NULL,
  included_items LONGTEXT NOT NULL DEFAULT ('[]'),
  excluded_items LONGTEXT NOT NULL DEFAULT ('[]'),
  third_party_costs_note TEXT NULL,
  valid_from DATE NULL,
  valid_until DATE NULL,
  published BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_price_lists_provider_published (provider_id, published),
  CONSTRAINT chk_price_lists_total CHECK (total_euro IS NULL OR total_euro >= 0),
  CONSTRAINT chk_price_lists_dates CHECK (valid_until IS NULL OR valid_from IS NULL OR valid_until >= valid_from),
  CONSTRAINT chk_price_lists_included_json CHECK (JSON_VALID(included_items)),
  CONSTRAINT chk_price_lists_excluded_json CHECK (JSON_VALID(excluded_items)),
  CONSTRAINT fk_price_lists_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE CASCADE,
  CONSTRAINT fk_price_lists_service FOREIGN KEY (service_type_id) REFERENCES service_types(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inquiry_provider_assignments (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  inquiry_id BIGINT UNSIGNED NOT NULL,
  provider_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  assigned_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  assigned_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  revoked_at DATETIME(3) NULL,
  revoked_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  revocation_reason VARCHAR(500) NULL,
  active_inquiry_id BIGINT UNSIGNED GENERATED ALWAYS AS (CASE WHEN status = 'active' THEN inquiry_id ELSE NULL END) PERSISTENT,
  PRIMARY KEY (id),
  UNIQUE KEY uq_inquiry_assignment_one_active (active_inquiry_id),
  UNIQUE KEY uq_inquiry_assignment_id_provider (id, provider_id),
  KEY idx_inquiry_assignment_history (inquiry_id, assigned_at, id),
  KEY idx_inquiry_assignment_provider (provider_id, status, assigned_at),
  CONSTRAINT chk_inquiry_assignment_status CHECK (status IN ('active','revoked')),
  CONSTRAINT chk_inquiry_assignment_state CHECK (
    (status = 'active' AND revoked_at IS NULL AND revoked_by_user_id IS NULL AND revocation_reason IS NULL)
    OR (status = 'revoked' AND revoked_at IS NOT NULL AND revocation_reason IS NOT NULL)
  ),
  CONSTRAINT fk_inquiry_assignment_inquiry FOREIGN KEY (inquiry_id) REFERENCES inquiries(id) ON DELETE RESTRICT,
  CONSTRAINT fk_inquiry_assignment_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE RESTRICT,
  CONSTRAINT fk_inquiry_assignment_assigned_by FOREIGN KEY (assigned_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_inquiry_assignment_revoked_by FOREIGN KEY (revoked_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
