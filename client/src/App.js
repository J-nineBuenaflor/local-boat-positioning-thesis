import React from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { BoatProvider } from './context/BoatContext';
import Layout from './components/Layout';
import Home from './pages/Home';
import History from './pages/History';
import Archive from './pages/Archive';
import Setpoint from './pages/Setpoint';
import './App.css';

function App() {
  return (
    <Router>
      <BoatProvider>
        <Layout>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/history" element={<History />} />
            <Route path="/archive" element={<Archive />} />
            <Route path="/setpoint" element={<Setpoint />} />
          </Routes>
        </Layout>
      </BoatProvider>
    </Router>
  );
}

export default App;
