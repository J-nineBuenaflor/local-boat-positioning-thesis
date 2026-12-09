import React from 'react';
import './PositionInfo.css';

const PositionInfo = ({ position, waypointCount }) => {
  // Straight-line distance from the origin (0, 0), which is anchor 1
  const distance = Math.hypot(position.x, position.y);

  return (
    <div className="position-info">
      <div className="position-card">
        <h3>Current Position</h3>
        <div className="position-data">
          <div>
            <p>X-POSITION</p>
            <span>{position.x.toFixed(3)} m</span>
          </div>
          <div>
            <p>Y-POSITION</p>
            <span>{position.y.toFixed(3)} m</span>
          </div>
          <div className="position-distance">
            <p>ACTUAL DISTANCE FROM ORIGIN</p>
            <span>{distance.toFixed(3)} m ({(distance * 100).toFixed(1)} cm)</span>
          </div>
        </div>
      </div>

      <div className="path-info">
        <h3>Active Path</h3>
        <div className="path-data">
          <div>
            <p>Waypoints</p>
            <span>{waypointCount}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default PositionInfo;