const { getPool } = require('../config/database');
const CONFIG = require('../../config');

async function updateDatabaseSchema() {
  console.log('🔧 Updating Database Schema...\n');
  
  const pool = getPool();
  
  try {
    // Check and add boat_id to position_logs if missing
    console.log('Checking position_logs table...');
    const [boatColumns] = await pool.execute(
      `SHOW COLUMNS FROM position_logs LIKE 'boat_id'`
    );
    
    if (boatColumns.length === 0) {
      console.log('  ➕ Adding boat_id column to position_logs...');
      await pool.execute(
        `ALTER TABLE position_logs ADD COLUMN boat_id INT(11) DEFAULT NULL`
      );
      console.log('  ✅ boat_id column added to position_logs');
    } else {
      console.log('  ✅ boat_id column already exists in position_logs');
    }
    
    // Check and add compute_x to position_logs if missing
    console.log('Checking compute_x column in position_logs...');
    const [computeXColumns] = await pool.execute(
      `SHOW COLUMNS FROM position_logs LIKE 'compute_x'`
    );
    
    if (computeXColumns.length === 0) {
      console.log('  ➕ Adding compute_x column to position_logs...');
      await pool.execute(
        `ALTER TABLE position_logs ADD COLUMN compute_x DECIMAL(12,6) NOT NULL DEFAULT 0.000000`
      );
      console.log('  ✅ compute_x column added to position_logs');
    } else {
      console.log('  ✅ compute_x column already exists in position_logs');
    }
    
    // Check and add compute_y to position_logs if missing
    console.log('Checking compute_y column in position_logs...');
    const [computeYColumns] = await pool.execute(
      `SHOW COLUMNS FROM position_logs LIKE 'compute_y'`
    );
    
    if (computeYColumns.length === 0) {
      console.log('  ➕ Adding compute_y column to position_logs...');
      await pool.execute(
        `ALTER TABLE position_logs ADD COLUMN compute_y DECIMAL(12,6) NOT NULL DEFAULT 0.000000`
      );
      console.log('  ✅ compute_y column added to position_logs');
    } else {
      console.log('  ✅ compute_y column already exists in position_logs');
    }
    
    // Check if sessions table exists
    console.log('\nChecking sessions table...');
    const [tables] = await pool.execute(
      `SHOW TABLES LIKE 'sessions'`
    );
    
    if (tables.length === 0) {
      console.log('  ➕ Creating sessions table...');
      await pool.execute(`
        CREATE TABLE sessions (
          session_id INT(11) PRIMARY KEY AUTO_INCREMENT,
          type VARCHAR(20) DEFAULT 'history',
          event_type VARCHAR(50) DEFAULT 'waypoint',
          position_id INT(11),
          timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (position_id) REFERENCES position_logs(position_id) ON DELETE CASCADE
        )
      `);
      console.log('  ✅ sessions table created');
    } else {
      console.log('  ✅ sessions table already exists');
      
      // Check and add missing columns to sessions
      const [sessType] = await pool.execute(
        `SHOW COLUMNS FROM sessions LIKE 'type'`
      );
      
      if (sessType.length === 0) {
        console.log('  ➕ Adding type column to sessions...');
        await pool.execute(
          `ALTER TABLE sessions ADD COLUMN type VARCHAR(20) DEFAULT 'history'`
        );
        console.log('  ✅ type column added to sessions');
      } else {
        console.log('  ✅ type column already exists in sessions');
      }
      
      // Check and add event_type column to sessions if missing
      const [sessEventType] = await pool.execute(
        `SHOW COLUMNS FROM sessions LIKE 'event_type'`
      );
      
      if (sessEventType.length === 0) {
        console.log('  ➕ Adding event_type column to sessions...');
        await pool.execute(
          `ALTER TABLE sessions ADD COLUMN event_type VARCHAR(50) DEFAULT 'waypoint' AFTER type`
        );
        console.log('  ✅ event_type column added to sessions');
      } else {
        console.log('  ✅ event_type column already exists in sessions');
      }
      
      const [sessPosId] = await pool.execute(
        `SHOW COLUMNS FROM sessions LIKE 'position_id'`
      );
      
      if (sessPosId.length === 0) {
        console.log('  ➕ Adding position_id column to sessions...');
        await pool.execute(
          `ALTER TABLE sessions ADD COLUMN position_id INT(11) DEFAULT NULL`
        );
        console.log('  ✅ position_id column added to sessions');
      } else {
        console.log('  ✅ position_id column already exists in sessions');
      }
    }
    
    console.log('\n✅ Database schema update complete!\n');
    
    // Show final table structures
    console.log('📊 Final Table Structures:\n');
    
    console.log('position_logs:');
    const [posStructure] = await pool.execute('DESCRIBE position_logs');
    posStructure.forEach(col => {
      console.log(`  - ${col.Field} (${col.Type})`);
    });
    
    console.log('\nsessions:');
    const [sessStructure] = await pool.execute('DESCRIBE sessions');
    sessStructure.forEach(col => {
      console.log(`  - ${col.Field} (${col.Type})`);
    });
    
    console.log('\n✨ All tables are ready!\n');
    
    process.exit(0);
  } catch (error) {
    console.error('❌ Error updating database schema:', error);
    console.error('\nPlease check:');
    console.error('1. Database connection settings in config.js');
    console.error('2. Database user has ALTER TABLE permissions');
    console.error('3. Tables exist and are accessible\n');
    process.exit(1);
  }
}

// Run the update
updateDatabaseSchema();
