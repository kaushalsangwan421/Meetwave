import axios from 'axios';

function getDefaultServiceUrl(port) {
  if (typeof window === 'undefined') {
    return `http://localhost:${port}`;
  }

  const protocol = window.location.protocol || 'http:';
  const hostname = window.location.hostname || 'localhost';
  return `${protocol}//${hostname}:${port}`;
}

const SPRING_API = process.env.REACT_APP_SPRING_API || getDefaultServiceUrl(8080);

const api = axios.create({ baseURL: SPRING_API });

export function getApiErrorMessage(error, fallback) {
  return error?.response?.data?.error || fallback;
}

export const meetingApi = {
  create: (title, hostName, hostEmail) =>
    api.post('/api/meetings/create', { title, hostName, hostEmail }).then((r) => r.data),

  join: (code) =>
    api.get(`/api/meetings/join/${code}`).then((r) => r.data),

  validate: (code) =>
    api.get(`/api/meetings/validate/${code}`).then((r) => r.data),

  addParticipant: (code, name, token = '') =>
    api.post(`/api/meetings/${code}/participant`, { name, token }).then((r) => r.data),

  end: (code, token = '') =>
    api.post(`/api/meetings/${code}/end`, { token }).then((r) => r.data),

  verifyHost: (code, token = '') =>
    api.post(`/api/meetings/${code}/verify-host`, { token }).then((r) => r.data),

  setLock: (code, token, locked) =>
    api.post(`/api/meetings/${code}/lock`, { token, locked }).then((r) => r.data)
};

export default api;
