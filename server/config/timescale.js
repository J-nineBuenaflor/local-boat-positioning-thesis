const { Pool } = require('pg');
const CONFIG = require('../../config');

let pool = null;

const initializeTimescaleDB = async () => {
  try {
    const dbConfig = CONFIG.timescaledb;
    
    if (!dbConfig || !dbConfig.enabled) {
      console.log('TimescaleDB is disabled in configuration');
      return null;
    }

    pool = new Pool({
      host: dbConfig.host,
      port: dbConfig.port,
      user: dbConfig.user,
      password: dbConfig.password,
      database: dbConfig.database,
      max: dbConfig.connectionLimit || 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });
    
    // Test connection
    const client = await pool.connect();
    console.log('✅ TimescaleDB connected successfully');
    console.log(`   Database: ${dbConfig.database}`);

    // TimescaleDB Database Creation
    await client.query(`
    CREATE TABLE IF NOT EXISTS raw_position (
      raw_position_id BIGSERIAL,
      x DOUBLE PRECISION NOT NULL,
      y DOUBLE PRECISION NOT NULL,
      timestamp TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (raw_position_id, timestamp)
    );`);

    await client.query(`
    CREATE TABLE IF NOT EXISTS raw_anchor_timestamps (
      raw_anchor_timestamps_id BIGSERIAL,
      blink_sequence BIGINT NOT NULL,
      tag_id         VARCHAR(50) NOT NULL,
      anchor_id      VARCHAR(50) NOT NULL,
      raw_timestamp  BIGINT NOT NULL,
      timestamp      TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (raw_anchor_timestamps_id, timestamp)
    );`);

    await client.query(`
    CREATE TABLE IF NOT EXISTS anchor_positions (
      anchor_positions_table_id BIGSERIAL,
      anchor_id  VARCHAR(50) UNIQUE,
      x          DOUBLE PRECISION NOT NULL,
      y          DOUBLE PRECISION NOT NULL,
      is_moving  BOOLEAN DEFAULT FALSE,
      PRIMARY KEY (anchor_positions_table_id)
    );`);
    
    // Check TimescaleDB extension
    try {
      await client.query('CREATE EXTENSION IF NOT EXISTS timescaledb;');
    } catch (extError) {
      console.log('   ⚠️ Failed to load timescaledb extension');
    }

    // Create hypertables (one query per statement)
    try {
      await client.query("SELECT create_hypertable('raw_position', 'timestamp', if_not_exists => TRUE);");
      await client.query("SELECT create_hypertable('raw_anchor_timestamps', 'timestamp', if_not_exists => TRUE);");
      console.log('   ✅ Hypertable created for raw_position & raw_anchor_timestamps');
    } catch (hyperError) {
      console.log('   ⚠️ Failed to create hypertables on TimescaleDB:', hyperError.message);
    }

    // Retention policy (one query per statement)
    try {
      await client.query("SELECT add_retention_policy('raw_position', INTERVAL '7 days', NULL, TRUE, TRUE, TRUE);");
      await client.query("SELECT add_retention_policy('raw_anchor_timestamps', INTERVAL '7 days', NULL, TRUE, TRUE, TRUE);");
    } catch (retentionError) {
      // ignore retention policy errors
    }
    
    client.release();
    return pool;
  } catch (error) {
    console.error('❌ TimescaleDB connection failed:', error.message);
    console.error('\nPlease check:');
    console.error('1. TimescaleDB/PostgreSQL server is running');
    console.error('2. Database credentials in config.js are correct');
    console.error('3. Database "navigation" exists');
    throw error;
  }
};

const getTimescalePool = () => {
  if (!pool) {
    throw new Error('TimescaleDB not initialized. Call initializeTimescaleDB() first.');
  }
  return pool;
};

const getLatestTrackerPosition = async () => {
  if (!pool) return null;
  try {
    const result = await pool.query(
      'SELECT x, y, extract(epoch from timestamp) * 1000 as timestamp FROM raw_position ORDER BY timestamp DESC LIMIT 1'
    );
    if (result.rows.length > 0) {
      return {
        x: result.rows[0].x,
        y: result.rows[0].y,
        timestamp: parseInt(result.rows[0].timestamp)
      };
    }
    return null;
  } catch (error) {
    console.error('Error fetching latest position from TimescaleDB:', error.message);
    return null;
  }
};

const getAllAnchorPositions = async () => {
  if (!pool) return null;
  try {
    const result = await pool.query(
      'SELECT anchor_id, x, y, is_moving FROM anchor_positions ORDER BY anchor_id'
    );
    if (result.rows.length > 0) {
      return result.rows.map(row => ({
        anchor_id: row.anchor_id,
        x: row.x,
        y: row.y,
        is_moving: row.is_moving
      }));
    }
    return [];
  } catch (error) {
    console.error('Error fetching anchor positions from TimescaleDB:', error.message);
    return [];
  }
};

module.exports = {
  initializeTimescaleDB,
  getTimescalePool,
  getLatestTrackerPosition,
  getAllAnchorPositions
};