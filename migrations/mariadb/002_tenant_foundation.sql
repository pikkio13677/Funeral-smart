-- MariaDB tenant foundation. Additive only; run after schema.mariadb.sql.
-- MariaDB 10.11 / InnoDB. This creates tenant structures but does NOT backfill
-- existing records or enable tenant routes.
CREATE TABLE IF NOT EXISTS companies (
  id CHAR(36) NOT NULL PRIMARY KEY DEFAULT (UUID()),
  legal_name VARCHAR(180) NOT NULL,
  vat_number VARCHAR(20), address TEXT, city VARCHAR(100), province VARCHAR(80),
  email VARCHAR(254), phone VARCHAR(40),
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  plan_code VARCHAR(40) NOT NULL DEFAULT 'trial',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT chk_companies_status CHECK (status IN ('active','suspended','closed')),
  KEY idx_companies_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS company_memberships (
  id CHAR(36) NOT NULL PRIMARY KEY DEFAULT (UUID()),
  company_id CHAR(36) NOT NULL, user_id CHAR(36) NOT NULL,
  role VARCHAR(24) NOT NULL, status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CONSTRAINT chk_membership_role CHECK (role IN ('admin','manager','operator','warehouse','accounting')),
  CONSTRAINT chk_membership_status CHECK (status IN ('active','invited','suspended','revoked')),
  CONSTRAINT uq_membership_company_user UNIQUE (company_id,user_id),
  CONSTRAINT uq_membership_user_id_id UNIQUE (user_id,id),
  CONSTRAINT uq_membership_id_company UNIQUE (id,company_id),
  CONSTRAINT uq_membership_id_company_user UNIQUE (id,company_id,user_id),
  CONSTRAINT fk_membership_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT fk_membership_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE,
  KEY idx_membership_user_status (user_id,status),
  KEY idx_membership_company_status (company_id,status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE app_users
  ADD COLUMN IF NOT EXISTS email VARCHAR(254) NULL,
  ADD COLUMN IF NOT EXISTS email_verified_at DATETIME(3) NULL,
  ADD COLUMN IF NOT EXISTS verified_email VARCHAR(254)
    GENERATED ALWAYS AS (CASE WHEN email_verified_at IS NOT NULL THEN email ELSE NULL END) PERSISTENT;
CREATE UNIQUE INDEX uq_app_users_verified_email_mariadb ON app_users(verified_email);

ALTER TABLE app_sessions ADD COLUMN IF NOT EXISTS active_membership_id CHAR(36) NULL;
ALTER TABLE app_sessions
  ADD CONSTRAINT fk_sessions_active_membership_user
  FOREIGN KEY (user_id,active_membership_id)
  REFERENCES company_memberships(user_id,id) ON DELETE RESTRICT;
CREATE INDEX idx_sessions_active_membership ON app_sessions(active_membership_id);

ALTER TABLE customers ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;
ALTER TABLE funeral_cases ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;
ALTER TABLE staff ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;
ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;
ALTER TABLE invoices ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL;

ALTER TABLE customers ADD CONSTRAINT fk_customers_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
ALTER TABLE funeral_cases ADD CONSTRAINT fk_cases_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
ALTER TABLE staff ADD CONSTRAINT fk_staff_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
ALTER TABLE vehicles ADD CONSTRAINT fk_vehicles_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
ALTER TABLE inventory_items ADD CONSTRAINT fk_inventory_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
ALTER TABLE stock_movements ADD CONSTRAINT fk_stock_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
ALTER TABLE tasks ADD CONSTRAINT fk_tasks_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
ALTER TABLE invoices ADD CONSTRAINT fk_invoices_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
ALTER TABLE payments ADD CONSTRAINT fk_payments_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;

CREATE UNIQUE INDEX uq_cases_company_id_id ON funeral_cases(company_id,id);
CREATE UNIQUE INDEX uq_customers_company_id_id ON customers(company_id,id);
CREATE UNIQUE INDEX uq_staff_company_id_id ON staff(company_id,id);
CREATE UNIQUE INDEX uq_inventory_company_id_id ON inventory_items(company_id,id);
CREATE UNIQUE INDEX uq_invoices_company_id_id ON invoices(company_id,id);
CREATE UNIQUE INDEX uq_cases_company_case_code ON funeral_cases(company_id,case_code);
CREATE UNIQUE INDEX uq_invoices_company_invoice_number ON invoices(company_id,invoice_number);
CREATE UNIQUE INDEX uq_inventory_company_sku ON inventory_items(company_id,sku);

ALTER TABLE funeral_cases ADD CONSTRAINT fk_cases_company_customer
  FOREIGN KEY (company_id,customer_id) REFERENCES customers(company_id,id);
ALTER TABLE stock_movements ADD CONSTRAINT fk_stock_company_item
  FOREIGN KEY (company_id,item_id) REFERENCES inventory_items(company_id,id);
ALTER TABLE stock_movements ADD CONSTRAINT fk_stock_company_case
  FOREIGN KEY (company_id,case_id) REFERENCES funeral_cases(company_id,id);
ALTER TABLE tasks ADD CONSTRAINT fk_tasks_company_case
  FOREIGN KEY (company_id,case_id) REFERENCES funeral_cases(company_id,id);
ALTER TABLE tasks ADD CONSTRAINT fk_tasks_company_staff
  FOREIGN KEY (company_id,assigned_to) REFERENCES staff(company_id,id);
ALTER TABLE invoices ADD CONSTRAINT fk_invoices_company_case
  FOREIGN KEY (company_id,case_id) REFERENCES funeral_cases(company_id,id);
ALTER TABLE invoices ADD CONSTRAINT fk_invoices_company_customer
  FOREIGN KEY (company_id,customer_id) REFERENCES customers(company_id,id);
ALTER TABLE payments ADD CONSTRAINT fk_payments_company_invoice
  FOREIGN KEY (company_id,invoice_id) REFERENCES invoices(company_id,id);

ALTER TABLE audit_log
  ADD COLUMN IF NOT EXISTS company_id CHAR(36) NULL,
  ADD COLUMN IF NOT EXISTS membership_id CHAR(36) NULL;
ALTER TABLE audit_log ADD CONSTRAINT fk_audit_company_membership
  FOREIGN KEY (membership_id,company_id,user_id)
  REFERENCES company_memberships(id,company_id,user_id) ON DELETE RESTRICT;
ALTER TABLE audit_log ADD CONSTRAINT fk_audit_company
  FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT;
CREATE INDEX idx_audit_company_created ON audit_log(company_id,created_at);

CREATE TABLE IF NOT EXISTS company_invitations (
  id CHAR(36) NOT NULL PRIMARY KEY DEFAULT (UUID()),
  company_id CHAR(36) NOT NULL, email VARCHAR(254) NOT NULL,
  role VARCHAR(24) NOT NULL, token_hash CHAR(64) NOT NULL UNIQUE,
  invited_by_membership_id CHAR(36) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  expires_at DATETIME(3) NOT NULL, accepted_at DATETIME(3), revoked_at DATETIME(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  pending_email VARCHAR(254) GENERATED ALWAYS AS (CASE WHEN status='pending' THEN email ELSE NULL END) PERSISTENT,
  CONSTRAINT chk_invitation_role CHECK (role IN ('admin','manager','operator','warehouse','accounting')),
  CONSTRAINT chk_invitation_status CHECK (status IN ('pending','accepted','revoked','expired')),
  CONSTRAINT chk_invitation_token CHECK (token_hash REGEXP '^[a-f0-9]{64}$'),
  CONSTRAINT chk_invitation_email CHECK (email=LOWER(TRIM(email))),
  CONSTRAINT chk_invitation_accepted CHECK ((status='accepted')=(accepted_at IS NOT NULL)),
  CONSTRAINT chk_invitation_revoked CHECK ((status='revoked')=(revoked_at IS NOT NULL)),
  CONSTRAINT fk_invitation_company FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE RESTRICT,
  CONSTRAINT fk_invitation_membership FOREIGN KEY (invited_by_membership_id,company_id)
    REFERENCES company_memberships(id,company_id) ON DELETE RESTRICT,
  UNIQUE KEY uq_invitation_pending_email (company_id,pending_email),
  KEY idx_invitation_company_status (company_id,status,created_at),
  KEY idx_invitation_expiry (expires_at,status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS email_verification_challenges (
  id CHAR(36) NOT NULL PRIMARY KEY DEFAULT (UUID()),
  user_id CHAR(36) NOT NULL, email VARCHAR(254) NOT NULL,
  code_hash CHAR(64) NOT NULL, attempts SMALLINT NOT NULL DEFAULT 0,
  expires_at DATETIME(3) NOT NULL, consumed_at DATETIME(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  pending_user_id CHAR(36) GENERATED ALWAYS AS (CASE WHEN consumed_at IS NULL THEN user_id ELSE NULL END) PERSISTENT,
  CONSTRAINT chk_email_challenge_hash CHECK (code_hash REGEXP '^[a-f0-9]{64}$'),
  CONSTRAINT chk_email_challenge_attempts CHECK (attempts BETWEEN 0 AND 5),
  CONSTRAINT chk_email_challenge_email CHECK (email=LOWER(TRIM(email))),
  CONSTRAINT fk_email_challenge_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE,
  UNIQUE KEY uq_email_challenge_pending_user (pending_user_id),
  KEY idx_email_challenge_user_created (user_id,created_at),
  KEY idx_email_challenge_expiry (expires_at,consumed_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
