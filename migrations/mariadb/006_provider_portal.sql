-- MariaDB provider portal schema; isolated/staging only.
CREATE TABLE IF NOT EXISTS provider_user_access (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  role VARCHAR(24) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_provider_user_access_provider_user (provider_id,user_id),
  KEY idx_provider_user_access_user_status (user_id,status),
  CONSTRAINT chk_provider_user_access_role CHECK (role IN ('provider_admin','provider_operator')),
  CONSTRAINT chk_provider_user_access_status CHECK (status IN ('active','suspended','revoked')),
  CONSTRAINT fk_provider_user_access_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE RESTRICT,
  CONSTRAINT fk_provider_user_access_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_inquiry_responses (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  assignment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  provider_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status VARCHAR(20) NOT NULL,
  reason VARCHAR(500) NOT NULL,
  responded_by_user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  responded_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_provider_inquiry_response_assignment (assignment_id),
  KEY idx_provider_inquiry_response_provider_time (provider_id,responded_at),
  CONSTRAINT chk_provider_inquiry_response_status CHECK (status IN ('accepted','rejected')),
  CONSTRAINT fk_provider_response_assignment_provider FOREIGN KEY (assignment_id,provider_id)
    REFERENCES inquiry_provider_assignments(id,provider_id) ON DELETE RESTRICT,
  CONSTRAINT fk_provider_response_user FOREIGN KEY (responded_by_user_id) REFERENCES app_users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_provider_response_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS provider_portal_audit_log (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  provider_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  assignment_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  action VARCHAR(80) NOT NULL,
  reason VARCHAR(500) NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY idx_provider_portal_audit_provider_time (provider_id,created_at,id),
  CONSTRAINT fk_provider_portal_audit_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE RESTRICT,
  CONSTRAINT fk_provider_portal_audit_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_provider_portal_audit_assignment FOREIGN KEY (assignment_id,provider_id)
    REFERENCES inquiry_provider_assignments(id,provider_id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
