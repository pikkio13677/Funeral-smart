'use strict';

const express = require('express');
const { authorizeTenant } = require('./tenant-permissions');

function createTenantDashboardRouter(pool) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL or MariaDB database adapter is required.');
  }
  const maria = pool.dialect === 'mariadb';
  if (!maria && pool.dialect && pool.dialect !== 'postgres') {
    throw new TypeError('Unsupported database dialect for tenant dashboard.');
  }

  const router = express.Router();
  router.use((req, res, next) => {
    if (!req.tenant?.companyId || !req.tenant?.membershipId || !req.tenant?.role) {
      return res.status(403).json({ error: 'Contesto aziendale verificato richiesto.' });
    }
    return next();
  });

  router.get('/dashboard', authorizeTenant('dashboard', 'read'), async (req, res, next) => {
    const companyId = req.tenant.companyId;
    try {
      const queries = maria
        ? [
            "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status IN ('open','planned','in_progress') THEN 1 ELSE 0 END),0) AS active FROM funeral_cases WHERE company_id = ?",
            'SELECT COUNT(*) AS total FROM customers WHERE company_id = ?',
            'SELECT COUNT(*) AS total FROM staff WHERE company_id = ? AND active = TRUE',
            "SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status = 'available' THEN 1 ELSE 0 END),0) AS available FROM vehicles WHERE company_id = ?",
            'SELECT COALESCE(SUM(CASE WHEN quantity <= min_quantity THEN 1 ELSE 0 END),0) AS low FROM inventory_items WHERE company_id = ?',
            "SELECT COUNT(*) AS open FROM tasks WHERE company_id = ? AND status IN ('open','in_progress')",
            `SELECT COALESCE(SUM(GREATEST(i.amount - COALESCE(p.paid,0),0)),0) AS outstanding
             FROM invoices i
             LEFT JOIN (
               SELECT invoice_id, company_id, SUM(amount) AS paid
               FROM payments GROUP BY invoice_id, company_id
             ) p ON p.invoice_id = i.id AND p.company_id = i.company_id
             WHERE i.company_id = ? AND i.status IN ('issued','partial','overdue')`
          ]
        : [
            "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status IN ('open','planned','in_progress'))::int AS active FROM funeral_cases WHERE company_id = $1",
            'SELECT COUNT(*)::int AS total FROM customers WHERE company_id = $1',
            'SELECT COUNT(*)::int AS total FROM staff WHERE company_id = $1 AND active = TRUE',
            "SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='available')::int AS available FROM vehicles WHERE company_id = $1",
            'SELECT COUNT(*) FILTER (WHERE quantity <= min_quantity)::int AS low FROM inventory_items WHERE company_id = $1',
            "SELECT COUNT(*)::int AS open FROM tasks WHERE company_id = $1 AND status IN ('open','in_progress')",
            `SELECT COALESCE(SUM(GREATEST(i.amount - COALESCE(p.paid,0),0)),0)::numeric(12,2) AS outstanding
             FROM invoices i
             LEFT JOIN (
               SELECT invoice_id, company_id, SUM(amount) AS paid
               FROM payments GROUP BY invoice_id, company_id
             ) p ON p.invoice_id = i.id AND p.company_id = i.company_id
             WHERE i.company_id = $1 AND i.status IN ('issued','partial','overdue')`
          ];
      const results = await Promise.all(queries.map(sql => pool.query(sql, [companyId])));
      const [cases, customers, staff, vehicles, stock, tasks, invoices] = results;
      return res.json({ data: {
        cases: cases.rows[0],
        customers: customers.rows[0],
        activeStaff: staff.rows[0].total,
        vehicles: vehicles.rows[0],
        lowStock: stock.rows[0].low,
        openTasks: tasks.rows[0].open,
        outstandingEuro: invoices.rows[0].outstanding
      }});
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = createTenantDashboardRouter;
