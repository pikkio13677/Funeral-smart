'use strict';

if (process.env.DATABASE_DRIVER === 'mariadb') {
  const { runMariaDbMigrations } = require('./migrate-mariadb');
  runMariaDbMigrations()
    .then(result => process.stdout.write('MariaDB staging migrations complete for ' + result.database + '.\\n'))
    .catch(error => {
      process.stderr.write('ERRORE MIGRAZIONI MARIADB: ' + error.message + '\\n');
      process.exitCode = 1;
    });
} else {
  require('./migrate');
}
