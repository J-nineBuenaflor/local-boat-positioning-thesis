import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import api from '../services/api';

const BoatContext = createContext();

export const useBoat = () => {
  const context = useContext(BoatContext);
  if (!context) {
    throw new Error('useBoat must be used within a BoatProvider');
  }
  return context;
};

// Pseudo database for docking station only (not in database)
let pseudoDB = {
  dockingStation: { x: 0, y: 0, name: 'Docking Station' }
};

export const BoatProvider = ({ children }) => {
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [heading, setHeading] = useState(0);
  const [telemetryPosition, setTelemetryPosition] = useState({ x: 0, y: 0 });
  const [anchors, setAnchors] = useState([]);
  const [hardwareStatus, setHardwareStatus] = useState({
    calSys: null,
    calMag: null,
    headingOffset: 0,
    targetReached: false,
    isEStop: true,
    timestamp: null
  });
  const [path, setPath] = useState([]);
  const [waypoints, setWaypoints] = useState([]);
  const [archivedWaypoints, setArchivedWaypoints] = useState([]);
  const [setpoints, setSetpoints] = useState([]);
  const [isNavigating, setIsNavigating] = useState(false);
  const [targetPosition, setTargetPosition] = useState(null);
  const [navigationQueue, setNavigationQueue] = useState([]);
  const [currentTargetIndex, setCurrentTargetIndex] = useState(0);
  const [dockingStation, setDockingStation] = useState(pseudoDB.dockingStation);
  const [isConnected, setIsConnected] = useState(false);
  const [lastUpdateTime, setLastUpdateTime] = useState(Date.now());
  const [simulationMode, setSimulationMode] = useState(false);
  const [mapRange, setMapRangeState] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('boatMapRange'));
      if (saved && saved.x >= 1 && saved.x <= 1000 && saved.y >= 1 && saved.y <= 1000) {
        return { x: Number(saved.x), y: Number(saved.y) };
      }
    } catch (e) { /* ignore */ }
    return { x: 10, y: 10 };
  });

  const setMapRange = useCallback((r) => {
    const x = Number(r?.x);
    const y = Number(r?.y);
    if (x >= 1 && x <= 1000 && y >= 1 && y <= 1000) {
      const next = { x, y };
      setMapRangeState(next);
      try { localStorage.setItem('boatMapRange', JSON.stringify(next)); } catch (e) { /* ignore */ }
    }
  }, []);

  const clearPath = useCallback(() => { setPath([]); }, []);

  const navigationSavedRef = useRef(false);
  const simulationFrozenRef = useRef(false);
  const lastPositionRef = useRef({ x: 0, y: 0 });
  const stoppedTimeRef = useRef(null);
  const stopLoggedRef = useRef(false);
  const lastStoppedPositionRef = useRef(null);

  // ==========================================
  // 1. LOGGING FUNCTIONS
  // ==========================================
  const logStopEvent = useCallback(async (pos) => {
    try {
      const positionResponse = await api.post('/waypoints', { x: pos.x, y: pos.y });
      await api.post('/sessions', {
        position_id: positionResponse.data.id,
        type: 'history',
        event_type: 'stop'
      });
      console.log('✅ Stop event logged to database');
    } catch (error) {
      console.error('❌ Error logging stop event:', error.message);
    }
  }, []);

  const logTargetReachedEvent = useCallback(async (pos) => {
    if (navigationSavedRef.current) return;
    navigationSavedRef.current = true;

    try {
      const positionResponse = await api.post('/waypoints', { x: pos.x, y: pos.y });
      await api.post('/sessions', {
        position_id: positionResponse.data.id,
        type: 'history',
        event_type: 'target_reached'
      });
      console.log('✅ Target reached event logged');
    } catch (error) {
      console.error('❌ Error logging target reached:', error.message);
      navigationSavedRef.current = false;
    }
  }, []);

  // ==========================================
  // 2. CHECKING FUNCTIONS
  // ==========================================
  const checkForStopEvent = useCallback((newPosition) => {
    const dx = Math.abs(newPosition.x - lastPositionRef.current.x);
    const dy = Math.abs(newPosition.y - lastPositionRef.current.y);
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (distance <= 0.5) {
      if (!stoppedTimeRef.current) {
        stoppedTimeRef.current = Date.now();
        lastStoppedPositionRef.current = { ...newPosition };
      } else {
        const stoppedDuration = Date.now() - stoppedTimeRef.current;
        if (stoppedDuration >= 5000 && !stopLoggedRef.current) {
          logStopEvent(newPosition);
          stopLoggedRef.current = true;
        }
      }
    } else {
      stoppedTimeRef.current = null;
      stopLoggedRef.current = false;
      lastPositionRef.current = newPosition;
    }
  }, [logStopEvent]);

  const checkTargetReached = useCallback((currentPos) => {
    if (!targetPosition) return;

    const dx = targetPosition.x - currentPos.x;
    const dy = targetPosition.y - currentPos.y;
    const distance = Math.sqrt(dx * dx + dy * dy);

    if (distance < 0.5) {
      logTargetReachedEvent(currentPos);

      if (navigationQueue.length > 0 && currentTargetIndex < navigationQueue.length - 1) {
        const nextIndex = currentTargetIndex + 1;
        setCurrentTargetIndex(nextIndex);
        const nextTarget = navigationQueue[nextIndex];
        setTargetPosition(nextTarget);
        navigationSavedRef.current = false;

        if (simulationMode) {
          api.post('/navigation/sim-target', { x: nextTarget.x, y: nextTarget.y })
            .catch(err => console.error('Failed to report sim target:', err));
        } else {
          api.post('/hardware/navigate', { x: nextTarget.x, y: nextTarget.y })
            .catch(err => console.error('Failed to send next hardware target:', err));
        }
      } else {
        setIsNavigating(false);
        setNavigationQueue([]);
        setCurrentTargetIndex(0);
        setTargetPosition(null);
        clearPath();
        if (!simulationMode) {
          api.post('/hardware/emergency-stop').catch(err => console.error('Failed to park boat:', err));
        }
      }
    }
  }, [targetPosition, navigationQueue, currentTargetIndex, logTargetReachedEvent, simulationMode, clearPath]);

  // ==========================================
  // 3. REACT EFFECTS (Initial Fetch & WebSocket)
  // ==========================================
  useEffect(() => {
    api.get('/anchors')
      .then((res) => {
        if (Array.isArray(res.data) && res.data.length > 0) {
          setAnchors(res.data.map(a => ({
            anchor_id: a.anchor_id || a.id,
            x: Number(a.x),
            y: Number(a.y)
          })));
        }
      })
      .catch(() => { /* WebSocket will supply anchors once connected */ });
  }, []);

  const checkTargetReachedRef = useRef(checkTargetReached);
  const checkForStopEventRef = useRef(checkForStopEvent);
  checkTargetReachedRef.current = checkTargetReached;
  checkForStopEventRef.current = checkForStopEvent;

  useEffect(() => {
    const ws = new WebSocket(`ws://${window.location.host}`);
    let lastRenderTime = 0;

    ws.onopen = () => {
      console.log('✅ Connected to live boat telemetry WebSocket');
      setIsConnected(true);
    };

    ws.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data);

        if (message.type === 'solver-diag') {
          console.log('🧠 [Solver Diag]:', message.data);
        }

        if (message.type === 'hardware-status' && message.data) {
          setHardwareStatus(message.data);
          return;
        }

        if (message.type === 'tracker' && message.data) {
          if (simulationMode && simulationFrozenRef.current) {
            console.log('Tracker message ignored: simulation frozen');
            return;
          }

          if (simulationMode) {
            console.log('[SIM DIAG] incoming:', message.data.x, message.data.y,
              '| stoppedRef:', lastStoppedPositionRef.current,
              '| simMode:', simulationMode);
          } else {
            console.log(`[LIVE DIAG] X=${Number(message.data.x).toFixed(2)}, Y=${Number(message.data.y).toFixed(2)}, H=${message.data.heading ?? 0}°`);
          }

          if (simulationMode && lastStoppedPositionRef.current) {
            const staleX = Math.abs(message.data.x - lastStoppedPositionRef.current.x);
            const staleY = Math.abs(message.data.y - lastStoppedPositionRef.current.y);
            if (staleX < 0.1 && staleY < 0.1) {
              console.log('Tracker message ignored: stale stopped position');
              return;
            }
          }

          const now = Date.now();
          if (now - lastRenderTime > 100) {
            const newPos = { x: message.data.x, y: message.data.y };

            setPosition(newPos);
            setTelemetryPosition(newPos);
            if (message.data.heading !== undefined) setHeading(message.data.heading);
            setLastUpdateTime(now);
            setIsConnected(true);

            setPath(prev => {
              if (prev.length > 0) {
                const lastPoint = prev[prev.length - 1];
                const dx = newPos.x - lastPoint.x;
                const dy = newPos.y - lastPoint.y;
                const distance = Math.sqrt(dx * dx + dy * dy);

                if (distance < 0.1) return prev;
                if (distance > 2.0) return [newPos];
              }

              const newPath = [...prev, newPos];
              if (newPath.length > 50) return newPath.slice(newPath.length - 50);
              return newPath;
            });

            checkTargetReachedRef.current(newPos);
            checkForStopEventRef.current(newPos);

            lastRenderTime = now;
          }
        } else if (message.type === 'anchors' && Array.isArray(message.data)) {
          setAnchors(message.data.map(a => ({
            anchor_id: a.anchor_id || a.id,
            x: Number(a.x),
            y: Number(a.y)
          })));
        }
      } catch (error) {
        console.error('Error parsing WebSocket data:', error);
      }
    };

    ws.onerror = (error) => {
      console.error('WebSocket Error:', error);
      setIsConnected(false);
    };

    ws.onclose = () => {
      console.log('WebSocket connection closed');
      setIsConnected(false);
    };

    return () => ws.close();
  }, [simulationMode]);

  const virtualPositionRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (simulationMode && !isNavigating) {
      virtualPositionRef.current = { ...position };
    }
  }, [simulationMode, isNavigating, position]);

  useEffect(() => {
    if (simulationMode) {
      lastStoppedPositionRef.current = null;
      stoppedTimeRef.current = null;
      stopLoggedRef.current = false;
      navigationSavedRef.current = false;
    }
  }, [simulationMode]);

  useEffect(() => {
    const interval = setInterval(() => {
      const timeSinceUpdate = Date.now() - lastUpdateTime;
      if (timeSinceUpdate > 5000) {
        setIsConnected(false);
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [lastUpdateTime, simulationMode]);

  // ==========================================
  // 4. HARDWARE CALIBRATION, ANCHOR & UWB RESET
  // ==========================================
  const softResetUWB = useCallback(async () => {
    setPath([]);
    stoppedTimeRef.current = null;
    stopLoggedRef.current = false;
    const response = await api.post('/hardware/reset-uwb');
    console.log('🔄 Soft UWB Reset sent to Boat Tag (compass preserved)');
    return response.data;
  }, []);

  const alignHeading = useCallback(async (desiredHeading = 0) => {
    const response = await api.post('/hardware/align-heading', { heading: Number(desiredHeading) });
    console.log(`🧭 Align Heading sent (nose -> ${desiredHeading}°)`);
    return response.data;
  }, []);

  const setHeadingOffset = useCallback(async (offset) => {
    const response = await api.post('/hardware/heading-offset', { offset: Number(offset) });
    console.log(`🧭 Heading Offset set to ${offset}°`);
    return response.data;
  }, []);

  const saveCompassCalibration = useCallback(async () => {
    const response = await api.post('/hardware/calibration', { action: 'save' });
    console.log('💾 Save BNO055 calibration command sent');
    return response.data;
  }, []);

  const clearCompassCalibration = useCallback(async () => {
    const response = await api.post('/hardware/calibration', { action: 'clear' });
    console.log('🗑️ Clear BNO055 calibration command sent');
    return response.data;
  }, []);

  const updateAnchors = useCallback(async (anchorList) => {
    const response = await api.post('/hardware/anchors', { anchors: anchorList });
    if (Array.isArray(response.data?.anchors)) {
      setAnchors(response.data.anchors.map(a => ({
        anchor_id: a.anchor_id || a.id,
        x: Number(a.x),
        y: Number(a.y)
      })));
    }
    return response.data;
  }, []);

  // ==========================================
  // 5. GENERAL NAVIGATION & WAYPOINT FUNCTIONS
  // ==========================================
  const addWaypoint = useCallback(async (clickX, clickY) => {
    try {
      const targetX = typeof clickX === 'number' ? clickX : position.x;
      const targetY = typeof clickY === 'number' ? clickY : position.y;

      const positionResponse = await api.post('/waypoints', { x: targetX, y: targetY });
      const sessionResponse = await api.post('/sessions', { position_id: positionResponse.data.id, type: 'history' });
      const waypoint = sessionResponse.data;

      setWaypoints(prev => [...prev, waypoint]);
      return waypoint;
    } catch (error) {
      console.error('❌ Error adding waypoint:', error.message);
      return null;
    }
  }, [position]);

  const removeWaypoint = useCallback(async (id) => {
    try {
      await api.delete(`/sessions/${id}`);
      setWaypoints(prev => prev.filter(w => w.id !== id));
    } catch (error) {
      console.error('Error removing waypoint:', error);
    }
  }, []);

  const loadWaypoints = useCallback(async () => {
    try {
      const response = await api.get('/sessions?type=history');
      setWaypoints(response.data);
    } catch (error) {
      setWaypoints([]);
    }
  }, []);

  const loadArchivedWaypoints = useCallback(async () => {
    try {
      const response = await api.get('/sessions?type=archive');
      setArchivedWaypoints(response.data);
    } catch (error) {
      setArchivedWaypoints([]);
    }
  }, []);

  const archiveWaypoint = useCallback(async (waypoint) => {
    try {
      await api.put(`/sessions/${waypoint.id}/archive`);
      return waypoint;
    } catch (error) {
      return null;
    }
  }, []);

  const deleteArchivedWaypoint = useCallback(async (id) => {
    try {
      await api.delete(`/sessions/${id}`);
      setArchivedWaypoints(prev => prev.filter(w => w.id !== id));
    } catch (error) {
      console.error('Error deleting archived waypoint:', error);
    }
  }, []);

  const restoreWaypoint = useCallback(async (id) => {
    try {
      await api.put(`/sessions/${id}/restore`);
      await loadWaypoints();
      await loadArchivedWaypoints();
    } catch (error) {
      console.error('Error restoring waypoint:', error);
    }
  }, [loadWaypoints, loadArchivedWaypoints]);

  const addSetpoint = useCallback(async (name, x, y) => {
    try {
      const response = await api.post('/setpoints', { name, x, y });
      const setpoint = response.data;
      setSetpoints(prev => [...prev, setpoint]);
      return setpoint;
    } catch (error) {
      const msg = error.response?.data?.error || 'Failed to create setpoint';
      console.error('❌ Error creating setpoint:', msg);
      throw new Error(msg);
    }
  }, []);

  const loadSetpoints = useCallback(async () => {
    try {
      const response = await api.get('/setpoints');
      setSetpoints(response.data);
    } catch (error) {
      setSetpoints([]);
    }
  }, []);

  const deleteSetpoint = useCallback(async (id) => {
    try {
      await api.delete(`/setpoints/${id}`);
      setSetpoints(prev => prev.filter(s => s.id !== id));
    } catch (error) {
      console.error('❌ Error deleting setpoint:', error.message);
    }
  }, []);

  const deploySetpoints = useCallback((selectedSetpoints) => {
    if (selectedSetpoints.length === 0) return;
    setNavigationQueue(selectedSetpoints);
    setCurrentTargetIndex(0);
    setTargetPosition(selectedSetpoints[0]);
    setIsNavigating(true);
    navigationSavedRef.current = false;
    simulationFrozenRef.current = false;

    if (simulationMode) {
      api.post('/simulation/start').catch(() => {});
      api.post('/navigation/sim-target', { x: selectedSetpoints[0].x, y: selectedSetpoints[0].y })
        .catch(err => console.error('Failed to report sim target:', err));
    } else {
      const first = selectedSetpoints[0];
      const label = first.name || 'A';
      console.log(`Point ${label} set, navigating to: {x: ${first.x.toFixed(1)}, y: ${first.y.toFixed(1)}}`);
      api.post('/hardware/navigate', { x: first.x, y: first.y })
        .catch(err => console.error('Failed to send hardware navigation:', err));
    }
  }, [simulationMode]);

  const startNavigation = useCallback(async (target) => {
    setNavigationQueue([target]);
    setCurrentTargetIndex(0);
    setTargetPosition(target);
    setIsNavigating(true);
    navigationSavedRef.current = false;

    if (simulationMode) {
      await api.post('/simulation/start').catch(() => {});
      simulationFrozenRef.current = false;
      api.post('/navigation/sim-target', { x: target.x, y: target.y })
        .catch(err => console.error('Failed to report sim target:', err));
    } else {
      try {
        await api.post('/hardware/navigate', { x: target.x, y: target.y });
        simulationFrozenRef.current = false;
        const label = target.name || 'A';
        console.log(`Point ${label} set, navigating to: {x: ${target.x.toFixed(1)}, y: ${target.y.toFixed(1)}}`);
        console.log('📡 TARGET COORDINATES SENT TO ESP32:', target);
      } catch (error) {
        console.error('CRITICAL: Failed to send coordinates to hardware!', error.message);
      }
    }
  }, [simulationMode]);

  const cancelNavigation = useCallback(async () => {
    setTargetPosition(null);
    setNavigationQueue([]);
    setCurrentTargetIndex(0);
    setIsNavigating(false);
    console.log('🛑 E-STOP ACTIVATED: Navigation cancelled in UI');
    simulationFrozenRef.current = true;

    if (simulationMode) {
      try {
        const resp = await api.post('/simulation/stop');
        console.log('🛑 SIMULATION STOPPED ON EMERGENCY STOP:', resp.data);
      } catch (error) {
        console.error('CRITICAL: Failed to stop simulation on emergency stop!', error.message);
      }
    } else {
      try {
        await api.post('/hardware/emergency-stop');
        console.log('🔌 HARDWARE HALT COMMAND SENT TO ESP32');
      } catch (error) {
        console.error('CRITICAL: Failed to send hardware stop command!', error.message);
      }
    }
  }, [simulationMode]);

  const updateDockingStation = useCallback((x, y) => {
    const newDocking = { x, y, name: 'Docking Station' };
    pseudoDB.dockingStation = newDocking;
    setDockingStation(newDocking);
  }, []);

  const resetDockingStation = useCallback(() => {
    const defaultDocking = { x: 0, y: 0, name: 'Docking Station' };
    pseudoDB.dockingStation = defaultDocking;
    setDockingStation(defaultDocking);
  }, []);

  const resetBoatPosition = useCallback(async () => {
    if (!simulationMode) {
      // Live Mode: soft-reset DWM3000 & flush filters on Boat Tag (compass stays intact!)
      try {
        await softResetUWB();
      } catch (error) {
        console.error('CRITICAL: Failed to send soft UWB reset!', error.message);
      }
      return;
    }

    // Simulation Mode: reset virtual boat to anchor centroid and stop sim
    const centroid = anchors.length >= 3
      ? {
          x: anchors.reduce((s, a) => s + a.x, 0) / anchors.length,
          y: anchors.reduce((s, a) => s + a.y, 0) / anchors.length
        }
      : { x: 0.0, y: -1.67 };

    setPosition(centroid);
    setTelemetryPosition(centroid);
    virtualPositionRef.current = { ...centroid };
    setPath([]);
    setTargetPosition(null);
    setNavigationQueue([]);
    setCurrentTargetIndex(0);
    setIsNavigating(false);

    lastPositionRef.current = { ...centroid };
    stoppedTimeRef.current = null;
    stopLoggedRef.current = false;
    simulationFrozenRef.current = true;

    try {
      const resp = await api.post('/simulation/stop');
      console.log('🎯 SIMULATION STOPPED ON RESET POSITION:', resp.data);
    } catch (error) {
      console.error('CRITICAL: Failed to stop simulation on reset position!', error.message);
    }
  }, [anchors, simulationMode, softResetUWB]);

  const goToDockingStation = useCallback(() => {
    startNavigation(dockingStation);
  }, [dockingStation, startNavigation]);

  const value = {
    position, telemetryPosition, heading, anchors, hardwareStatus, path, waypoints, archivedWaypoints, setpoints,
    isNavigating, targetPosition, navigationQueue, dockingStation, isConnected, lastUpdateTime, simulationMode,
    setSimulationMode, mapRange, setMapRange, clearPath, addWaypoint, removeWaypoint, loadWaypoints,
    loadArchivedWaypoints, archiveWaypoint, deleteArchivedWaypoint, restoreWaypoint, addSetpoint, loadSetpoints,
    deleteSetpoint, deploySetpoints, startNavigation, cancelNavigation, updateDockingStation, resetDockingStation,
    resetBoatPosition, goToDockingStation, softResetUWB, alignHeading, setHeadingOffset,
    saveCompassCalibration, clearCompassCalibration, updateAnchors
  };

  return <BoatContext.Provider value={value}>{children}</BoatContext.Provider>;
};