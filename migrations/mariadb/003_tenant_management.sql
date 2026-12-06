-- MariaDB tenant schema for the remaining management modules.
-- Apply only to an explicitly provisioned disposable/staging MariaDB database.
-- Never run against Hestia or a production database during this audit.
-- UUIDs are supplied by the application as canonical 36-character strings.

CREATE TABLE IF NOT EXISTS staff (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  role VARCHAR(100) NOT NULL,
  phone VARCHAR(40) NULL,
  email VARCHAR(254) NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_staff_company_id_id (company_id, id),
  KEY idx_staff_company_active_name (company_id, active, last_name, first_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vehicles (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  plate VARCHAR(20) NOT NULL,
  make_model VARCHAR(120) NOT NULL,
  vehicle_type VARCHAR(80) NOT NULL DEFAULT 'Funebre',
  status VARCHAR(24) NOT NULL DEFAULT 'available',
  next_maintenance DATE NULL,
  notes VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_vehicles_plate (plate),
  UNIQUE KEY uq_vehicles_company_id_id (company_id, id),
  KEY idx_vehicles_company_status (company_id, status),
  CONSTRAINT chk_vehicles_status CHECK (status IN ('available','assigned','maintenance','inactive'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory_items (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sku VARCHAR(60) NULL,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(100) NOT NULL,
  quantity DECIMAL(12,2) NOT NULL DEFAULT 0,
  min_quantity DECIMAL(12,2) NOT NULL DEFAULT 0,
  unit VARCHAR(30) NOT NULL DEFAULT 'pz',
  unit_cost DECIMAL(10,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_inventory_company_id_id (company_id, id),
  UNIQUE KEY uq_inventory_company_sku (company_id, sku),
  KEY idx_inventory_company_name (company_id, name),
  KEY idx_inventory_company_low_stock (company_id, quantity, min_quantity),
  CONSTRAINT chk_inventory_quantity CHECK (quantity >= 0),
  CONSTRAINT chk_inventory_min_quantity CHECK (min_quantity >= 0),
  CONSTRAINT chk_inventory_unit_cost CHECK (unit_cost >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_movements (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  item_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  movement_type VARCHAR(12) NOT NULL,
  quantity DECIMAL(12,2) NOT NULL,
  reason VARCHAR(300) NULL,
  case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_stock_movements_company_item_date (company_id, item_id, created_at),
  KEY idx_stock_movements_company_case (company_id, case_id),
  CONSTRAINT chk_stock_movements_type CHECK (movement_type IN ('in','out')),
  CONSTRAINT chk_stock_movements_quantity CHECK (quantity > 0),
  CONSTRAINT fk_stock_movements_item_same_company
    FOREIGN KEY (company_id, item_id) REFERENCES inventory_items(company_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_stock_movements_case_same_company
    FOREIGN KEY (company_id, case_id) REFERENCES funeral_cases(company_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS tasks (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(180) NOT NULL,
  description VARCHAR(1500) NULL,
  due_date DATETIME(3) NULL,
  priority VARCHAR(12) NOT NULL DEFAULT 'normal',
  status VARCHAR(16) NOT NULL DEFAULT 'open',
  case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  assigned_to CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_tasks_company_id_id (company_id, id),
  KEY idx_tasks_company_status_due (company_id, status, due_date),
  KEY idx_tasks_company_assigned (company_id, assigned_to),
  CONSTRAINT chk_tasks_priority CHECK (priority IN ('low','normal','high','urgent')),
  CONSTRAINT chk_tasks_status CHECK (status IN ('open','in_progress','done','cancelled')),
  CONSTRAINT fk_tasks_case_same_company
    FOREIGN KEY (company_id, case_id) REFERENCES funeral_cases(company_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_tasks_staff_same_company
    FOREIGN KEY (company_id, assigned_to) REFERENCES staff(company_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS invoices (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invoice_number VARCHAR(60) NOT NULL,
  case_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  customer_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL,
  issue_date DATE NOT NULL DEFAULT (CURRENT_DATE),
  due_date DATE NULL,
  amount DECIMAL(10,2) NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'draft',
  notes VARCHAR(1000) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_invoices_company_id_id (company_id, id),
  UNIQUE KEY uq_invoices_company_number (company_id, invoice_number),
  KEY idx_invoices_company_status_due (company_id, status, due_date),
  CONSTRAINT chk_invoices_amount CHECK (amount >= 0),
  CONSTRAINT chk_invoices_status CHECK (status IN ('draft','issued','partial','paid','overdue','cancelled')),
  CONSTRAINT fk_invoices_case_same_company
    FOREIGN KEY (company_id, case_id) REFERENCES funeral_cases(company_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT,
  CONSTRAINT fk_invoices_customer_same_company
    FOREIGN KEY (company_id, customer_id) REFERENCES customers(company_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payments (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  company_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  invoice_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  amount DECIMAL(10,2) NOT NULL,
  payment_date DATE NOT NULL DEFAULT (CURRENT_DATE),
  method VARCHAR(40) NOT NULL,
  reference VARCHAR(120) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_payments_company_invoice_date (company_id, invoice_id, payment_date),
  CONSTRAINT chk_payments_amount CHECK (amount > 0),
  CONSTRAINT fk_payments_invoice_same_company
    FOREIGN KEY (company_id, invoice_id) REFERENCES invoices(company_id, id)
    ON UPDATE RESTRICT ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
