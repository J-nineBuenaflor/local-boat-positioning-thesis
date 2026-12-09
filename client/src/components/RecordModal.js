import React, { useState } from 'react';
import { useBoat } from '../context/BoatContext';
import './Modal.css';

const RecordModal = ({ position, onClose }) => {
  const { addWaypoint } = useBoat();
  const [name, setName] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSave = async () => {
    if (!name.trim()) {
      alert('Please enter a waypoint name');
      return;
    }

    try {
      setLoading(true);
      await addWaypoint(name);
      alert('Waypoint saved successfully!');
      onClose();
    } catch (error) {
      alert('Failed to save waypoint');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal active" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>Record Waypoint</h2>
          <button className="close-btn" onClick={onClose}>&times;</button>
        </div>
        <div className="modal-body">
          <div className="form-group">
            <label htmlFor="waypointName">Waypoint Name:</label>
            <input
              type="text"
              id="waypointName"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter waypoint name"
              autoFocus
            />
          </div>
          <div className="form-group">
            <label>Current Coordinates:</label>
            <div className="coords-display">
              X: {position.x.toFixed(3)}, Y: {position.y.toFixed(3)}
            </div>
          </div>
        </div>
        <div className="modal-footer">
          <button 
            className="btn btn-primary" 
            onClick={handleSave}
            disabled={loading}
          >
            {loading ? 'Saving...' : 'Save Waypoint'}
          </button>
          <button className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

export default RecordModal;
