import React, { useState } from 'react';
import { useBoat } from '../context/BoatContext';
import './Modal.css';

const ManualModal = ({ onClose }) => {
  const [name, setName] = useState('');
  const [x, setX] = useState('');
  const [y, setY] = useState('');
  const [loading, setLoading] = useState(false);

  // Pull in the addSetpoint function from your BoatContext
  const { addSetpoint } = useBoat();

  const handleSave = async () => {
    if (!name.trim() || !x || !y) {
      alert('Please fill in all fields');
      return;
    }

    const xCoord = parseFloat(x);
    const yCoord = parseFloat(y);

    if (isNaN(xCoord) || isNaN(yCoord)) {
      alert('Invalid coordinates');
      return;
    }

    // Updated limits to match your new 50x50m map (-25 to +25)
    if (xCoord < -25 || xCoord > 25 || yCoord < -25 || yCoord > 25) {
      alert('Coordinates must be between -25 and 25 meters');
      return;
    }

    try {
      setLoading(true);
      
      // Send directly to the Setpoints database using your Context function!
      await addSetpoint(name, xCoord, yCoord);
      
      alert('Setpoint successfully added!');
      onClose();
    } catch (error) {
      console.error('Error saving manual position:', error);
      alert(error.message || 'Failed to save setpoint: duplicate coordinates');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal active" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Manual Position Input</h2>
          <button className="close-btn" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">
          <div className="form-group">
            <label htmlFor="manualName">Position Name:</label>
            <input
              type="text"
              id="manualName"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter position name"
              autoFocus
            />
          </div>
          <div className="form-group">
            <label htmlFor="manualX">X Coordinate (meters):</label>
            <input
              type="number"
              id="manualX"
              value={x}
              onChange={(e) => setX(e.target.value)}
              placeholder="Enter X coordinate (-25 to 25)"
              step="0.1"
              min="-25"
              max="25"
            />
          </div>
          <div className="form-group">
            <label htmlFor="manualY">Y Coordinate (meters):</label>
            <input
              type="number"
              id="manualY"
              value={y}
              onChange={(e) => setY(e.target.value)}
              placeholder="Enter Y coordinate (-25 to 25)"
              step="0.1"
              min="-25"
              max="25"
            />
          </div>
          <p style={{ fontSize: '0.875rem', color: '#64748b', marginTop: '0.5rem' }}>
            Range: -25 to +25 meters (origin at center)
          </p>
        </div>
        <div className="modal-footer">
          <button 
            className="btn btn-primary" 
            onClick={handleSave}
            disabled={loading}
          >
            {loading ? 'Saving...' : 'Save as Setpoint'}
          </button>
          <button className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export default ManualModal;