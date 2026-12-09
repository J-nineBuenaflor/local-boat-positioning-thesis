const express = require('express');
const router = express.Router();
const { getPool } = require('../config/database');

// Whitelist validation - setpoints.js can only access setpoint table
const ALLOWED_TABLES = ['setpoint'];

function validateTable(tableName) {
  if (!ALLOWED_TABLES.includes(tableName)) {
    throw new Error(`Invalid table: ${tableName}. Only ${ALLOWED_TABLES.join(', ')} are allowed in setpoints.js`);
  }
  return true;
}

validateTable('setpoint');

// Get all setpoints
router.get('/', async (req, res) => {
  try {
    const pool = getPool();
    const [rows] = await pool.execute(
      `SELECT 
        setpoint_id as id,
        name,
        x_coord as x,
        y_coord as y,
        timestamp
      FROM setpoint 
      ORDER BY timestamp DESC`
    );
    
    const setpoints = rows.map(row => ({
      id: row.id,
      name: row.name,
      x: parseFloat(row.x),
      y: parseFloat(row.y),
      timestamp: new Date(row.timestamp).getTime()
    }));
    
    res.json(setpoints);
  } catch (error) {
    console.error('Error fetching setpoints:', error);
    res.status(500).json({ error: 'Failed to fetch setpoints' });
  }
});

// Get single setpoint by ID
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();
    
    const [rows] = await pool.execute(
      `SELECT 
        setpoint_id as id,
        name,
        x_coord as x,
        y_coord as y,
        timestamp
      FROM setpoint 
      WHERE setpoint_id = ?`,
      [id]
    );
    
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Setpoint not found' });
    }
    
    const setpoint = {
      id: rows[0].id,
      name: rows[0].name,
      x: parseFloat(rows[0].x),
      y: parseFloat(rows[0].y),
      timestamp: new Date(rows[0].timestamp).getTime()
    };
    
    res.json(setpoint);
  } catch (error) {
    console.error('Error fetching setpoint:', error);
    res.status(500).json({ error: 'Failed to fetch setpoint' });
  }
});

// Create new setpoint
router.post('/', async (req, res) => {
  try {
    const { name, x, y } = req.body;
    
    if (!name || x === undefined || y === undefined) {
      return res.status(400).json({ error: 'Missing required fields: name, x, y' });
    }

    if (typeof x !== 'number' || typeof y !== 'number' || isNaN(x) || isNaN(y)) {
      return res.status(400).json({ error: 'Coordinates must be numbers' });
    }

    const pool = getPool();

    // Prevent duplicates: setpoint name must be unique, and (x_coord, y_coord) must be unique
    const [existingByName] = await pool.execute(
      `SELECT setpoint_id FROM setpoint WHERE name = ?`,
      [name]
    );
    const [existingByCoords] = await pool.execute(
      `SELECT setpoint_id FROM setpoint WHERE x_coord = ? AND y_coord = ?`,
      [x, y]
    );
    if (existingByName.length > 0 || existingByCoords.length > 0) {
      return res.status(409).json({ error: 'Duplicate found: setpoint name or coordinates already exist' });
    }

    const [result] = await pool.execute(
      `INSERT INTO setpoint (name, x_coord, y_coord, timestamp) 
       VALUES (?, ?, ?, NOW())`,
      [name, x, y]
    );
    
    const [newSetpoint] = await pool.execute(
      `SELECT 
        setpoint_id as id,
        name,
        x_coord as x,
        y_coord as y,
        timestamp
      FROM setpoint 
      WHERE setpoint_id = ?`,
      [result.insertId]
    );
    
    const setpoint = {
      id: newSetpoint[0].id,
      name: newSetpoint[0].name,
      x: parseFloat(newSetpoint[0].x),
      y: parseFloat(newSetpoint[0].y),
      timestamp: new Date(newSetpoint[0].timestamp).getTime()
    };
    
    res.status(201).json(setpoint);
  } catch (error) {
    console.error('Error creating setpoint:', error);
    res.status(500).json({ error: 'Failed to create setpoint' });
  }
});

// Update setpoint
router.put('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name, x, y } = req.body;

    const pool = getPool();

    // Build update query dynamically
    const updates = [];
    const values = [];

    if (name !== undefined) {
      updates.push('name = ?');
      values.push(name);
    }

    if (x !== undefined) {
      if (typeof x !== 'number' || isNaN(x)) {
        return res.status(400).json({ error: 'X coordinate must be a number' });
      }
      updates.push('x_coord = ?');
      values.push(x);
    }

    if (y !== undefined) {
      if (typeof y !== 'number' || isNaN(y)) {
        return res.status(400).json({ error: 'Y coordinate must be a number' });
      }
      updates.push('y_coord = ?');
      values.push(y);
    }

    if (updates.length === 0) {
      return res.status(400).json({ error: 'No fields to update' });
    }
    
    values.push(id);
    
    await pool.execute(
      `UPDATE setpoint SET ${updates.join(', ')} WHERE setpoint_id = ?`,
      values
    );
    
    // Get updated setpoint
    const [updated] = await pool.execute(
      `SELECT 
        setpoint_id as id,
        name,
        x_coord as x,
        y_coord as y,
        timestamp
      FROM setpoint 
      WHERE setpoint_id = ?`,
      [id]
    );
    
    if (updated.length === 0) {
      return res.status(404).json({ error: 'Setpoint not found' });
    }
    
    const setpoint = {
      id: updated[0].id,
      name: updated[0].name,
      x: parseFloat(updated[0].x),
      y: parseFloat(updated[0].y),
      timestamp: new Date(updated[0].timestamp).getTime()
    };
    
    res.json(setpoint);
  } catch (error) {
    console.error('Error updating setpoint:', error);
    res.status(500).json({ error: 'Failed to update setpoint' });
  }
});

// Delete setpoint
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();
    
    await pool.execute(`DELETE FROM setpoint WHERE setpoint_id = ?`, [id]);
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting setpoint:', error);
    res.status(500).json({ error: 'Failed to delete setpoint' });
  }
});

module.exports = router;