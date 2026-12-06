-- Tenant cutover constraints for MariaDB.
-- Reference DDL only: migrate-mariadb.js applies this migration through metadata-aware,
-- resumable checks. Do not execute this file directly; MariaDB DDL is not transactional.
-- This migration runs only after 001-006 on an explicitly provisioned disposable/staging DB.
-- Enforce company ownership at the database layer and scope vehicle plates by company.

ALTER TABLE vehicles
  DROP INDEX uq_vehicles_plate,
  ADD UNIQUE KEY uq_vehicles_company_plate (company_id, plate);

ALTER TABLE customers
  ADD CONSTRAINT fk_customers_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE funeral_cases
  ADD CONSTRAINT fk_funeral_cases_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE staff
  ADD CONSTRAINT fk_staff_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE vehicles
  ADD CONSTRAINT fk_vehicles_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE inventory_items
  ADD CONSTRAINT fk_inventory_items_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE stock_movements
  ADD CONSTRAINT fk_stock_movements_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE tasks
  ADD CONSTRAINT fk_tasks_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE invoices
  ADD CONSTRAINT fk_invoices_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE payments
  ADD CONSTRAINT fk_payments_company_id
  FOREIGN KEY (company_id) REFERENCES companies(id)
  ON UPDATE RESTRICT ON DELETE RESTRICT;
