import axios from 'axios';

const API_BASE_URL = process.env.REACT_APP_API_URL;

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
    'x-api-key': process.env.REACT_APP_BOAT_API_KEY
  }
});

// Waypoint API calls
export const getWaypoints = async (archived = false) => {
  try {
    const response = await api.get('/waypoints', { params: { archived } });
    return response.data;
  } catch (error) {
    console.error('Error fetching waypoints:', error);
    throw error;
  }
};

export const saveWaypoint = async (waypoint) => {
  try {
    const response = await api.post('/waypoints', waypoint);
    return response.data;
  } catch (error) {
    console.error('Error saving waypoint:', error);
    throw error;
  }
};

export const deleteWaypoint = async (id) => {
  try {
    const response = await api.delete(`/waypoints/${id}`);
    return response.data;
  } catch (error) {
    console.error('Error deleting waypoint:', error);
    throw error;
  }
};

export const archiveWaypoint = async (id) => {
  try {
    const response = await api.put(`/waypoints/${id}/archive`);
    return response.data;
  } catch (error) {
    console.error('Error archiving waypoint:', error);
    throw error;
  }
};

export const restoreWaypoint = async (id) => {
  try {
    const response = await api.put(`/waypoints/${id}/restore`);
    return response.data;
  } catch (error) {
    console.error('Error restoring waypoint:', error);
    throw error;
  }
};

// Navigation API calls
export const deployRoute = async (pointA, pointB) => {
  try {
    const response = await api.post('/navigation/deploy', { pointA, pointB });
    return response.data;
  } catch (error) {
    console.error('Error deploying route:', error);
    throw error;
  }
};

export const cancelNavigation = async () => {
  try {
    const response = await api.post('/navigation/cancel');
    return response.data;
  } catch (error) {
    console.error('Error canceling navigation:', error);
    throw error;
  }
};

export default api;
