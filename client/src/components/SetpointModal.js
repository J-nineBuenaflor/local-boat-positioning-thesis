import React, { useState } from 'react';
import { useBoat } from '../context/BoatContext';
import './Modal.css';

const SetpointModal = ({ onClose }) => {
  const { addSetpoint, mapRange } = useBoat();
  const [name, setName] = useState('');
  const [x, setX] = useState('');
  const [y, setY] = useState('');
  const [loading, setLoading] = useState(false);

  const maxX = Number(mapRange?.x) || 10;
  const maxY = Number(mapRange?.y) || 10;
  const minX = -maxX;
  const minY = -maxY;

  const handleSave = async () => {
    if (!name.trim() || x === '' || y === '') {
      alert('Please fill in all fields');
      return;
    }

    const xCoord = parseFloat(x);
    const yCoord = parseFloat(y);

    if (isNaN(xCoord) || isNaN(yCoord)) {
      alert('Invalid coordinates');
      return;
    }

    if (xCoord < minX || xCoord > maxX || yCoord < minY || yCoord > maxY) {
      alert(`Setpoint must be within X: ${minX} to ${maxX} and Y: ${minY} to ${maxY} meters.`);
      return;
    }

    try {
      setLoading(true);
      await addSetpoint(name, xCoord, yCoord);
      alert('Setpoint created successfully!');
      onClose();
    } catch (error) {
      alert(error.message || 'Failed to create setpoint.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal active" onClick={onClose}>
      <div className="modal-content modal-dark" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Manual Position Input</h2>
          <button className="close-btn" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">
          <div className="form-group">
            <label htmlFor="setpointName">Position Name:</label>
            <input
              type="text"
              id="setpointName"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter position name"
              autoFocus
            />
          </div>
          <div className="form-group">
            <label htmlFor="setpointX">X Coordinate (meters):</label>
            <input
              type="number"
              id="setpointX"
              value={x}
              onChange={(e) => setX(e.target.value)}
              placeholder={`Enter X coordinate (${minX} to ${maxX})`}
              step="0.1"
              min={minX}
              max={maxX}
            />
          </div>
          <div className="form-group">
            <label htmlFor="setpointY">Y Coordinate (meters):</label>
            <input
              type="number"
              id="setpointY"
              value={y}
              onChange={(e) => setY(e.target.value)}
              placeholder={`Enter Y coordinate (${minY} to ${maxY})`}
              step="0.1"
              min={minY}
              max={maxY}
            />
          </div>
          <p className="range-hint">
            Range: {minX} to {maxX} meters (X), {minY} to {maxY} meters (Y)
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

export default SetpointModal;