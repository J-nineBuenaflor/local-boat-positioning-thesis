const mysql = require('mysql2/promise');
const CONFIG = require('../../config');

let pool = null;

const initializeDatabase = async () => {
  try {
    // Use config from config.js
    const dbConfig = CONFIG.mariadb;

    if (!dbConfig.enabled) {
      console.log('MariaDB is disabled in configuration');
      return null;
    }

    pool = mysql.createPool({
      host: dbConfig.host,
      port: dbConfig.port,
      user: dbConfig.user,
      password: dbConfig.password,
      database: dbConfig.database,
      waitForConnections: true,
      connectionLimit: dbConfig.connectionLimit || 10,
      queueLimit: 0
    });

    // Test connection
    const connection = await pool.getConnection();
    console.log('✅ MariaDB connected successfully');
    console.log(`   Database: ${dbConfig.database}`);
    console.log(`   Host: ${dbConfig.host}:${dbConfig.port}`);
    console.log(`   User: ${dbConfig.user}`);

    // Create tables if they don't exist
    await connection.query(`
    CREATE TABLE IF NOT EXISTS position_logs (
      position_id INT(11) PRIMARY KEY AUTO_INCREMENT,
      timestamp   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      compute_x   DECIMAL(12,6) NOT NULL,
      compute_y   DECIMAL(12,6) NOT NULL,
      boat_id     INT(11) DEFAULT NULL,
      INDEX idx_timestamp (timestamp)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

    await connection.query(`
    CREATE TABLE IF NOT EXISTS sessions (
      session_id  INT(11) PRIMARY KEY AUTO_INCREMENT,
      type        VARCHAR(20)  DEFAULT 'history',
      event_type  VARCHAR(50)  DEFAULT 'waypoint',
      position_id INT(11),
      timestamp   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_type (type),
      INDEX idx_timestamp (timestamp),
      FOREIGN KEY (position_id) REFERENCES position_logs(position_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

    await connection.query(`
    CREATE TABLE IF NOT EXISTS setpoint (
      setpoint_id INT PRIMARY KEY AUTO_INCREMENT,
      name        VARCHAR(255) NOT NULL,
      x_coord     FLOAT NOT NULL,
      y_coord     FLOAT NOT NULL,
      timestamp   TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_timestamp (timestamp)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`);

    connection.release();
    return pool;
  } catch (error) {
    console.error('❌ Database connection failed:', error.message);
    console.error('\nPlease check:');
    console.error('1. MariaDB server is running');
    console.error('2. Database credentials in config.js are correct');
    console.error('3. Database exists');
    console.error('4. User has proper permissions');
    throw error;
  }
};

const getPool = () => {
  if (!pool) {
    throw new Error('Database not initialized. Call initializeDatabase() first.');
  }
  return pool;
};

module.exports = {
  initializeDatabase,
  getPool
};