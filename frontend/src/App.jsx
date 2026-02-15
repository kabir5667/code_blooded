import { Routes, Route } from 'react-router-dom';
import Dashboard from './pages/Dashboard';
import View from './pages/View';
import ToastContainer from './components/ToastContainer';

export default function App() {
  return (
    <>
      <ToastContainer />
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/view/:appId?" element={<View />} />
      </Routes>
    </>
  );
}
