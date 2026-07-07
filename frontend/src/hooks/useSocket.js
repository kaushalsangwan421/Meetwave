import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';

const MEDIA_SERVER = process.env.REACT_APP_MEDIA_SERVER || 'http://localhost:3001';

export function useSocket() {
  const socketRef = useRef(null);
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    const socket = io(MEDIA_SERVER, { transports: ['websocket'] });
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));

    return () => {
      socket.disconnect();
    };
  }, []);

  return { socket: socketRef.current, connected, socketRef };
}
