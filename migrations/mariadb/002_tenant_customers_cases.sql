-- MariaDB schema for the tenant-scoped customers and funeral cases slice.
-- Apply only to an explicitly provisioned disposable/staging MariaDB database.
-- This migration is intentionally separate from PostgreSQL schema.sql.
-- UUIDs are stored as canonical 36-character strings to match the API contract.

CREATE TABLE IF NOT EXISTS customers (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  phone VARCHAR(40) NULL,
  email VARCHAR(254) NULL,
  address VARCHAR(500) NULL,
  notes VARCHAR(1500) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_customers_company_id_id (company_id, id),
  KEY idx_customers_company_created (company_id, created_at),
  KEY idx_customers_company_name (company_id, last_name, first_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS funeral_cases (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  case_code VARCHAR(40) NOT NULL,
  customer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  deceased_first_name VARCHAR(100) NOT NULL,
  deceased_last_name VARCHAR(100) NOT NULL,
  date_of_death DATE NULL,
  service_type VARCHAR(80) NOT NULL,
  service_date DATETIME(3) NULL,
  location VARCHAR(180) NULL,
  destination VARCHAR(180) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'open',
  estimated_total DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  notes VARCHAR(2000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_funeral_cases_company_case_code (company_id, case_code),
  UNIQUE KEY uq_funeral_cases_company_id_id (company_id, id),
  KEY idx_funeral_cases_company_created (company_id, created_at),
  KEY idx_funeral_cases_company_status (company_id, status),
  KEY idx_funeral_cases_company_customer (company_id, customer_id),
  CONSTRAINT chk_funeral_cases_status
    CHECK (status IN ('open', 'planned', 'in_progress', 'completed', 'cancelled')),
  CONSTRAINT chk_funeral_cases_estimated_total
    CHECK (estimated_total >= 0),
  CONSTRAINT fk_funeral_cases_customer_same_company
    FOREIGN KEY (company_id, customer_id)
    REFERENCES customers (company_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
