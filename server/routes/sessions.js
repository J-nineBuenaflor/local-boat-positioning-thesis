const express = require('express');
const router = express.Router();
const { getPool } = require('../config/database');
const CONFIG = require('../../config');

// Whitelist validation function - sessions.js can access sessions and position_logs tables
const ALLOWED_TABLES = ['sessions', 'position_logs'];

function validateTable(tableName) {
  if (!ALLOWED_TABLES.includes(tableName)) {
    throw new Error(`Invalid table: ${tableName}. Only ${ALLOWED_TABLES.join(', ')} are allowed in sessions.js`);
  }
  return true;
}

// Validate sessions table access (primary table for this route)
validateTable('sessions');
// Also validate the tables used in JOIN queries
validateTable('position_logs');

// Get all sessions (history or archived) with coordinates
router.get('/', async (req, res) => {
  try {
    const { type = 'history' } = req.query; // 'history' or 'archive'
    const pool = getPool();
    
    // JOIN sessions with position_logs to get coordinates
    const [rows] = await pool.execute(
      `SELECT DISTINCT
        s.session_id as id,
        s.type,
        s.event_type,
        s.timestamp,
        s.position_id,
        p.compute_x as x,
        p.compute_y as y
      FROM sessions s
      LEFT JOIN position_logs p ON s.position_id = p.position_id
      WHERE s.type = ?
      ORDER BY s.timestamp DESC
      LIMIT 100`,
      [type]
    );
    
    // Transform to frontend format
    const sessions = rows.map(row => ({
      id: row.id,
      name: `Session ${row.id}`,
      x: row.x ? parseFloat(row.x) : 0,
      y: row.y ? parseFloat(row.y) : 0,
      timestamp: new Date(row.timestamp).getTime(),
      position_id: row.position_id,
      type: row.type,
      event_type: row.event_type || 'waypoint'
    }));
    
    res.json(sessions);
  } catch (error) {
    console.error('Error fetching sessions:', error);
    res.status(500).json({ error: 'Failed to fetch sessions' });
  }
});

// Create new session (save to history)
router.post('/', async (req, res) => {
  try {
    const { position_id, type = 'history', event_type = 'waypoint' } = req.body;
    
    if (!position_id) {
      return res.status(400).json({ error: 'Missing required field: position_id' });
    }
    
    const pool = getPool();
    
    // Insert new session
    const [result] = await pool.execute(
      `INSERT INTO sessions (type, position_id, event_type, timestamp) 
       VALUES (?, ?, ?, NOW())`,
      [type, position_id, event_type]
    );
    
    // Get the created session with coordinates
    const [newSession] = await pool.execute(
      `SELECT 
        s.session_id as id,
        s.type,
        s.event_type,
        s.timestamp,
        s.position_id,
        p.compute_x as x,
        p.compute_y as y
      FROM sessions s
      LEFT JOIN position_logs p ON s.position_id = p.position_id
      WHERE s.session_id = ?`,
      [result.insertId]
    );
    
    const session = {
      id: newSession[0].id,
      name: `Session ${newSession[0].id}`,
      x: newSession[0].x ? parseFloat(newSession[0].x) : 0,
      y: newSession[0].y ? parseFloat(newSession[0].y) : 0,
      timestamp: new Date(newSession[0].timestamp).getTime(),
      position_id: newSession[0].position_id,
      type: newSession[0].type,
      event_type: newSession[0].event_type || 'waypoint'
    };
    
    res.status(201).json(session);
  } catch (error) {
    console.error('Error creating session:', error);
    res.status(500).json({ error: 'Failed to create session' });
  }
});

// Archive a session (change type from 'history' to 'archive')
router.put('/:id/archive', async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();
    
    await pool.execute(
      `UPDATE sessions SET type = 'archive' WHERE session_id = ?`,
      [id]
    );
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error archiving session:', error);
    res.status(500).json({ error: 'Failed to archive session' });
  }
});

// Restore a session (change type from 'archive' to 'history')
router.put('/:id/restore', async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();
    
    await pool.execute(
      `UPDATE sessions SET type = 'history' WHERE session_id = ?`,
      [id]
    );
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error restoring session:', error);
    res.status(500).json({ error: 'Failed to restore session' });
  }
});

// Delete a session
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();
    
    await pool.execute(`DELETE FROM sessions WHERE session_id = ?`, [id]);
    
    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting session:', error);
    res.status(500).json({ error: 'Failed to delete session' });
  }
});

// Get single session by ID with coordinates
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const pool = getPool();
    
    const [rows] = await pool.execute(
      `SELECT 
        s.session_id as id,
        s.type,
        s.timestamp,
        s.position_id,
        p.compute_x as x,
        p.compute_y as y
      FROM sessions s
      LEFT JOIN position_logs p ON s.position_id = p.position_id
      WHERE s.session_id = ?`,
      [id]
    );
    
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }
    
    const session = {
      id: rows[0].id,
      name: `Session ${rows[0].id}`,
      x: rows[0].x ? parseFloat(rows[0].x) : 0,
      y: rows[0].y ? parseFloat(rows[0].y) : 0,
      timestamp: new Date(rows[0].timestamp).getTime(),
      position_id: rows[0].position_id,
      type: rows[0].type,
      event_type: rows[0].event_type || 'waypoint'
    };
    
    res.json(session);
  } catch (error) {
    console.error('Error fetching session:', error);
    res.status(500).json({ error: 'Failed to fetch session' });
  }
});

module.exports = router;
