#!/usr/bin/env node

/**
 * Database Verification Script
 * Tests connection to MariaDB and verifies table structure
 */

const mysql = require('mysql2/promise');
const CONFIG = require('../../config');

const colors = {
  reset: '\x1b[0m',
  green: '\x1b[32m',
  red: '\x1b[31m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  cyan: '\x1b[36m'
};

function log(message, color = 'reset') {
  console.log(`${colors[color]}${message}${colors.reset}`);
}

async function verifyDatabase() {
  log('\n🔍 Starting Database Verification...\n', 'cyan');

  // Step 1: Check configuration
  log('Step 1: Checking configuration from config.js...', 'blue');
  const dbConfig = CONFIG.mariadb;
  
  if (!dbConfig.enabled) {
    log('⚠️  MariaDB is disabled in config.js', 'yellow');
    log('Set enabled: true in config.js to use database', 'yellow');
    process.exit(0);
  }
  
  log('✅ MariaDB is enabled', 'green');
  log(`   Host: ${dbConfig.host}`, 'reset');
  log(`   Port: ${dbConfig.port}`, 'reset');
  log(`   User: ${dbConfig.user}`, 'reset');
  log(`   Database: ${dbConfig.database}`, 'reset');
  log(`   Table: ${dbConfig.table}\n`, 'reset');

  let connection;

  try {
    // Step 2: Test connection
    log('Step 2: Testing database connection...', 'blue');
    connection = await mysql.createConnection({
      host: dbConfig.host,
      port: dbConfig.port,
      user: dbConfig.user,
      password: dbConfig.password,
      database: dbConfig.database
    });

    log('✅ Successfully connected to MariaDB!\n', 'green');

    // Step 3: List tables
    log('Step 3: Checking available tables...', 'blue');
    const [tables] = await connection.execute('SHOW TABLES');
    
    if (tables.length === 0) {
      log('⚠️  No tables found in database', 'yellow');
    } else {
      log(`✅ Found ${tables.length} table(s):`, 'green');
      tables.forEach(table => {
        const tableName = Object.values(table)[0];
        if (tableName === dbConfig.table) {
          log(`   - ${tableName} ✓ (configured)`, 'green');
        } else {
          log(`   - ${tableName}`, 'reset');
        }
      });
    }
    console.log();

    // Step 4: Check configured table
    log(`Step 4: Verifying table: ${dbConfig.table}...`, 'blue');
    const tableNames = tables.map(t => Object.values(t)[0]);
    
    if (!tableNames.includes(dbConfig.table)) {
      log(`❌ Table '${dbConfig.table}' not found in database`, 'red');
      log('   Please update config.js with the correct table name\n', 'yellow');
      process.exit(1);
    }

    log(`✅ Table '${dbConfig.table}' exists`, 'green');
    
    // Step 5: Check table structure
    log('\nStep 5: Checking table structure...', 'blue');
    const [columns] = await connection.execute(`DESCRIBE ${dbConfig.table}`);
    
    log(`Table: ${dbConfig.table}`, 'cyan');
    log('Columns:', 'reset');
    columns.forEach(col => {
      log(`   ${col.Field.padEnd(20)} ${col.Type.padEnd(20)} ${col.Null === 'YES' ? 'NULL' : 'NOT NULL'}`, 'reset');
    });
    console.log();

    // Check for required columns
    const columnNames = columns.map(c => c.Field.toLowerCase());
    
    log('Step 6: Validating columns...', 'blue');
    
    // Check for ID column
    const hasId = columnNames.some(col => col.includes('id'));
    if (hasId) {
      log('✅ ID column found', 'green');
    } else {
      log('⚠️  No ID column found', 'yellow');
    }

    // Check for coordinate columns
    const hasX = columnNames.some(col => col.includes('x'));
    const hasY = columnNames.some(col => col.includes('y'));
    
    if (hasX && hasY) {
      log('✅ Coordinate columns (x, y) found', 'green');
    } else {
      log('⚠️  Coordinate columns not found', 'yellow');
    }

    // Check for timestamp
    const hasTimestamp = columnNames.some(col => col.includes('timestamp') || col.includes('time'));
    if (hasTimestamp) {
      log('✅ Timestamp column found', 'green');
    } else {
      log('⚠️  Timestamp column not found', 'yellow');
    }

    // Step 7: Test query
    log('\nStep 7: Testing sample query...', 'blue');
    const [rows] = await connection.execute(`SELECT * FROM ${dbConfig.table} LIMIT 5`);
    log(`✅ Query successful! Found ${rows.length} sample record(s)`, 'green');
    
    if (rows.length > 0) {
      log('\nSample data:', 'cyan');
      rows.forEach((row, index) => {
        log(`   Record ${index + 1}:`, 'reset');
        Object.entries(row).slice(0, 5).forEach(([key, value]) => {
          log(`      ${key}: ${value}`, 'reset');
        });
      });
    }

    console.log();
    log('═══════════════════════════════════════════════════', 'cyan');
    log('✅ Database verification completed successfully!', 'green');
    log('═══════════════════════════════════════════════════\n', 'cyan');
    log('You can now start the server with: npm start', 'blue');
    console.log();

  } catch (error) {
    log('\n❌ Database verification failed!', 'red');
    log(`Error: ${error.message}\n`, 'red');
    
    // Provide helpful error messages
    if (error.code === 'ER_ACCESS_DENIED_ERROR') {
      log('Troubleshooting:', 'yellow');
      log('  1. Check username and password in config.js', 'yellow');
      log('  2. Verify user has permissions to access the database', 'yellow');
      log('  3. Try: GRANT ALL PRIVILEGES ON database.* TO \'user\'@\'localhost\';', 'yellow');
    } else if (error.code === 'ER_BAD_DB_ERROR') {
      log('Troubleshooting:', 'yellow');
      log('  1. Check database name in config.js', 'yellow');
      log('  2. Verify database exists: SHOW DATABASES;', 'yellow');
      log('  3. Create database: CREATE DATABASE boat_pos_log;', 'yellow');
    } else if (error.code === 'ECONNREFUSED') {
      log('Troubleshooting:', 'yellow');
      log('  1. Check if MariaDB/MySQL server is running', 'yellow');
      log('  2. Verify host and port in config.js', 'yellow');
      log('  3. Check firewall settings', 'yellow');
    }
    
    process.exit(1);
  } finally {
    if (connection) {
      await connection.end();
    }
  }
}

// Run verification
verifyDatabase().catch(error => {
  log(`\n❌ Unexpected error: ${error.message}`, 'red');
  process.exit(1);
});
