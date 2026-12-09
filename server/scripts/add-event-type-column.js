const { getPool } = require('../config/database');

async function addEventTypeColumn() {
  const pool = getPool();
  
  try {
    console.log('Adding event_type column to sessions table...');
    
    // Check if column already exists
    const [columns] = await pool.execute(`
      SELECT COLUMN_NAME 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = 'boat_pos' 
      AND TABLE_NAME = 'sessions' 
      AND COLUMN_NAME = 'event_type'
    `);
    
    if (columns.length > 0) {
      console.log('event_type column already exists');
      return;
    }
    
    // Add event_type column
    await pool.execute(`
      ALTER TABLE sessions 
      ADD COLUMN event_type VARCHAR(50) DEFAULT 'waypoint' AFTER type
    `);
    
    console.log('✓ event_type column added successfully');
    console.log('  Possible values: waypoint, stop, target_reached');
    
  } catch (error) {
    console.error('Error adding event_type column:', error);
    throw error;
  } finally {
    await pool.end();
  }
}

// Run if called directly
if (require.main === module) {
  addEventTypeColumn()
    .then(() => {
      console.log('\nDatabase update complete!');
      process.exit(0);
    })
    .catch((error) => {
      console.error('\nDatabase update failed:', error);
      process.exit(1);
    });
}

module.exports = { addEventTypeColumn };
