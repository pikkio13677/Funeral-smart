'use strict';

const express = require('express');

function createMariaDbProviderAnalyticsRouter(pool) {
  if (!pool || pool.dialect !== 'mariadb' || typeof pool.query !== 'function') {
    throw new TypeError('MariaDB analytics router requires the MariaDB adapter.');
  }
  const router = express.Router();

  router.get('/dashboard/analytics', async (req, res, next) => {
    if (req.provider.role !== 'provider_admin') {
      return res.status(403).json({ error: 'Solo l’amministratore dell’impresa può consultare le statistiche aziendali.' });
    }

    try {
      const summaryResult = await pool.query(
        `SELECT DATE_FORMAT(CURRENT_DATE, '%Y-%m') AS currentMonth,
           (SELECT COUNT(*)
              FROM inquiry_provider_assignments assignment
             WHERE assignment.provider_id = ?
               AND assignment.assigned_at >= DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')
               AND assignment.assigned_at < DATE_ADD(DATE_FORMAT(CURRENT_DATE, '%Y-%m-01'), INTERVAL 1 MONTH)) AS monthRequests,
           (SELECT COUNT(*)
              FROM provider_inquiry_responses response
             WHERE response.provider_id = ?
               AND response.status = 'accepted'
               AND response.responded_at >= DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')
               AND response.responded_at < DATE_ADD(DATE_FORMAT(CURRENT_DATE, '%Y-%m-01'), INTERVAL 1 MONTH)) AS monthAccepted,
           (SELECT COUNT(*)
              FROM provider_inquiry_responses response
             WHERE response.provider_id = ?
               AND response.status = 'rejected'
               AND response.responded_at >= DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')
               AND response.responded_at < DATE_ADD(DATE_FORMAT(CURRENT_DATE, '%Y-%m-01'), INTERVAL 1 MONTH)) AS monthRejected,
           (SELECT ROUND(AVG(TIMESTAMPDIFF(MICROSECOND, assignment.assigned_at, response.responded_at) / 3600000000), 1)
              FROM provider_inquiry_responses response
              JOIN inquiry_provider_assignments assignment
                ON assignment.id = response.assignment_id
               AND assignment.provider_id = response.provider_id
             WHERE response.provider_id = ?
               AND response.responded_at >= DATE_FORMAT(CURRENT_DATE, '%Y-%m-01')
               AND response.responded_at < DATE_ADD(DATE_FORMAT(CURRENT_DATE, '%Y-%m-01'), INTERVAL 1 MONTH)
               AND response.responded_at >= assignment.assigned_at) AS averageResponseHours,
           (SELECT COUNT(*)
              FROM provider_user_access access
             WHERE access.provider_id = ?
               AND access.status = 'active') AS activeMembers`,
        [req.provider.providerId, req.provider.providerId, req.provider.providerId,
          req.provider.providerId, req.provider.providerId]
      );

      const trendResult = await pool.query(
        `SELECT DATE_FORMAT(assignment.assigned_at, '%Y-%m') AS month,
                COUNT(*) AS requestCount
           FROM inquiry_provider_assignments assignment
          WHERE assignment.provider_id = ?
            AND assignment.assigned_at >= DATE_FORMAT(DATE_SUB(CURRENT_DATE, INTERVAL 5 MONTH), '%Y-%m-01')
            AND assignment.assigned_at < DATE_ADD(DATE_FORMAT(CURRENT_DATE, '%Y-%m-01'), INTERVAL 1 MONTH)
          GROUP BY DATE_FORMAT(assignment.assigned_at, '%Y-%m')
          ORDER BY month`,
        [req.provider.providerId]
      );

      const responseTrend = await pool.query(
        `SELECT DATE_FORMAT(response.responded_at, '%Y-%m') AS month,
                COUNT(*) AS responseCount,
                SUM(CASE WHEN response.status = 'accepted' THEN 1 ELSE 0 END) AS acceptedCount,
                SUM(CASE WHEN response.status = 'rejected' THEN 1 ELSE 0 END) AS rejectedCount
           FROM provider_inquiry_responses response
          WHERE response.provider_id = ?
            AND response.responded_at >= DATE_FORMAT(DATE_SUB(CURRENT_DATE, INTERVAL 5 MONTH), '%Y-%m-01')
            AND response.responded_at < DATE_ADD(DATE_FORMAT(CURRENT_DATE, '%Y-%m-01'), INTERVAL 1 MONTH)
          GROUP BY DATE_FORMAT(response.responded_at, '%Y-%m')
          ORDER BY month`,
        [req.provider.providerId]
      );

      const assignmentsByMonth = new Map(trendResult.rows.map(row => [row.month, row]));
      const responsesByMonth = new Map(responseTrend.rows.map(row => [row.month, row]));
      const currentMonth = String(summaryResult.rows[0]?.currentMonth || new Date().toISOString().slice(0, 7));
      const [currentYear, currentMonthNumber] = currentMonth.split('-').map(Number);
      const trend = [];
      for (let offset = 5; offset >= 0; offset -= 1) {
        const date = new Date(Date.UTC(currentYear, currentMonthNumber - 1 - offset, 1));
        const month = date.toISOString().slice(0, 7);
        const assignments = assignmentsByMonth.get(month) || {};
        const responses = responsesByMonth.get(month) || {};
        trend.push({
          month,
          requestCount: Number(assignments.requestCount || 0),
          responseCount: Number(responses.responseCount || 0),
          acceptedCount: Number(responses.acceptedCount || 0),
          rejectedCount: Number(responses.rejectedCount || 0)
        });
      }

      const summary = summaryResult.rows[0] || {};
      res.set('Cache-Control', 'no-store').json({
        data: {
          summary: {
            monthRequests: Number(summary.monthRequests || 0),
            monthAccepted: Number(summary.monthAccepted || 0),
            monthRejected: Number(summary.monthRejected || 0),
            averageResponseHours: summary.averageResponseHours === null || summary.averageResponseHours === undefined
              ? null : Number(summary.averageResponseHours),
            activeMembers: Number(summary.activeMembers || 0)
          },
          trend
        }
      });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = createMariaDbProviderAnalyticsRouter;
