const express = require('express');
const router = express.Router();
const { getPool } = require('../config/database');
const CONFIG = require('../../config');

const TABLE_NAME = CONFIG.mariadb.table;

// Whitelist validation function - waypoints.js can ONLY access position_logs table
const ALLOWED_TABLES = ['position_logs'];

function validateTable(tableName) {
  if (!ALLOWED_TABLES.includes(tableName)) {
    throw new Error(`Invalid table: ${tableName}. Only ${ALLOWED_TABLES.join(', ')} are allowed in waypoints.js`);
  }
  return true;
}

// Validate position_logs table access
validateTable(TABLE_NAME);

// Get all waypoints (position logs)
router.get('/', async (req, res) => {
  try {
    const pool = getPool();
    const [rows] = await pool.execute(
      `SELECT 
        position_id as id,
        timestamp,
        compute_x as x,
        compute_y as y
      FROM ${TABLE_NAME} 
      ORDER BY timestamp DESC 
      LIMIT 100`
    );
    
    // Transform to match frontend format
    const waypoints = rows.map(row => ({
      id: row.id,
      name: `Position ${row.id}`,
      x: parseFloat(row.x),
      y: parseFloat(row.y),
      timestamp: new Date(row.timestamp).getTime(),
      archived: false
    }));
    
    res.json(waypoints);
  } catch (error) {
    console.error('Error fetching waypoints:', error);
    res.status(500).json({ error: 'Failed to fetch waypoints' });
  }
});

// Create waypoint (save position)
router.post('/', async (req, res) => {
  try {
    const { x, y } = req.body;
    
    if (x === undefined || y === undefined) {
      return res.status(400).json({ error: 'Missing required fields: x, y' });
    }

    //Execution with Pooling
    const pool = getPool();
    const [result] = await pool.execute(
      `INSERT INTO ${TABLE_NAME} (timestamp, compute_x, compute_y) 
       VALUES (NOW(), ?, ?)`,
      [x, y]
    );
    
    const [newWaypoint] = await pool.execute(
      `SELECT 
        position_id as id,
        timestamp,
        compute_x as x,
        compute_y as y
      FROM ${TABLE_NAME} 
      WHERE position_id = ?`,
      [result.insertId]
    );
    
    const waypoint = {
      id: newWaypoint[0].id,
      name: `Position ${newWaypoint[0].id}`,
      x: parseFloat(newWaypoint[0].x),
      y: parseFloat(newWaypoint[0].y),
      timestamp: new Date(newWaypoint[0].timestamp).getTime()
    };
    
    res.status(201).json(waypoint);
  } catch (error) {
    console.error('Error creating waypoint:', error);
    res.status(500).json({ error: 'Failed to create waypoint' });
  }
});

// Delete waypoint
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const pool = getPool();
    await pool.execute(`DELETE FROM ${TABLE_NAME} WHERE position_id = ?`, [id]);
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting waypoint:', error);
    res.status(500).json({ error: 'Failed to delete waypoint' });
  }
});

// Get waypoint by ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    
    const pool = getPool();
    const [rows] = await pool.execute(
      `SELECT 
        position_id as id,
        timestamp,
        compute_x as x,
        compute_y as y
      FROM ${TABLE_NAME} 
      WHERE position_id = ?`,
      [id]
    );
    
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Waypoint not found' });
    }
    
    const waypoint = {
      id: rows[0].id,
      name: `Position ${rows[0].id}`,
      x: parseFloat(rows[0].x),
      y: parseFloat(rows[0].y),
      timestamp: new Date(rows[0].timestamp).getTime()
    };
    
    res.json(waypoint);
  } catch (error) {
    console.error('Error fetching waypoint:', error);
    res.status(500).json({ error: 'Failed to fetch waypoint' });
  }
});

// Get recent positions (for history)
router.get('/recent/:limit', async (req, res) => {
  try {
    const { limit } = req.params;
    const maxLimit = Math.min(parseInt(limit) || 50, 500);
    
    const pool = getPool();
    const [rows] = await pool.execute(
      `SELECT 
        position_id as id,
        timestamp,
        compute_x as x,
        compute_y as y
      FROM ${TABLE_NAME} 
      ORDER BY timestamp DESC 
      LIMIT ?`,
      [maxLimit]
    );
    
    const waypoints = rows.map(row => ({
      id: row.id,
      name: `Position ${row.id}`,
      x: parseFloat(row.x),
      y: parseFloat(row.y),
      timestamp: new Date(row.timestamp).getTime()
    }));
    
    res.json(waypoints);
  } catch (error) {
    console.error('Error fetching recent positions:', error);
    res.status(500).json({ error: 'Failed to fetch recent positions' });
  }
});

module.exports = router;
