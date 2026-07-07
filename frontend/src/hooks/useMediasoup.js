import { useRef, useCallback, useState } from 'react';
import * as mediasoupClient from 'mediasoup-client';

const MEDIA_SERVER = process.env.REACT_APP_MEDIA_SERVER || 'http://localhost:3001';

export function useMediasoup(socket) {
  const deviceRef = useRef(null);
  const sendTransportRef = useRef(null);
  const recvTransportRef = useRef(null);
  const producersRef = useRef(new Map()); // kind -> producer
  const consumersRef = useRef(new Map()); // consumerId -> consumer

  const [localStream, setLocalStream] = useState(null);
  const [screenStream, setScreenStream] = useState(null);

  const initDevice = useCallback(async (rtpCapabilities) => {
    const device = new mediasoupClient.Device();
    await device.load({ routerRtpCapabilities: rtpCapabilities });
    deviceRef.current = device;
    return device;
  }, []);

  const createSendTransport = useCallback(async () => {
    return new Promise((resolve) => {
      socket.emit('create-transport', { direction: 'send' }, async ({ success, params, error }) => {
        if (!success) { console.error('create send transport:', error); return; }
        const transport = deviceRef.current.createSendTransport(params);

        transport.on('connect', ({ dtlsParameters }, callback, errback) => {
          socket.emit('connect-transport', { transportId: transport.id, dtlsParameters }, ({ success, error }) => {
            success ? callback() : errback(error);
          });
        });

        transport.on('produce', ({ kind, rtpParameters, appData }, callback, errback) => {
          socket.emit('produce', { transportId: transport.id, kind, rtpParameters, appData }, ({ success, producerId, error }) => {
            success ? callback({ id: producerId }) : errback(error);
          });
        });

        sendTransportRef.current = transport;
        resolve(transport);
      });
    });
  }, [socket]);

  const createRecvTransport = useCallback(async () => {
    return new Promise((resolve) => {
      socket.emit('create-transport', { direction: 'recv' }, async ({ success, params, error }) => {
        if (!success) { console.error('create recv transport:', error); return; }
        const transport = deviceRef.current.createRecvTransport(params);

        transport.on('connect', ({ dtlsParameters }, callback, errback) => {
          socket.emit('connect-transport', { transportId: transport.id, dtlsParameters }, ({ success, error }) => {
            success ? callback() : errback(error);
          });
        });

        recvTransportRef.current = transport;
        resolve(transport);
      });
    });
  }, [socket]);

  const startCamera = useCallback(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      audio: { echoCancellation: true, noiseSuppression: true, sampleRate: 48000 }
    });
    setLocalStream(stream);
    return stream;
  }, []);

  const produceTrack = useCallback(async (track, appData = {}) => {
    if (!sendTransportRef.current) return;
    const producer = await sendTransportRef.current.produce({ track, appData });
    producersRef.current.set(track.kind, producer);
    return producer;
  }, []);

  const consumeTrack = useCallback(async (producerId, kind) => {
    return new Promise((resolve) => {
      const device = deviceRef.current;
      socket.emit('consume', {
        producerId,
        rtpCapabilities: device.rtpCapabilities,
        transportId: recvTransportRef.current.id
      }, async ({ success, params, error }) => {
        if (!success) { console.error('consume:', error); return resolve(null); }
        const consumer = await recvTransportRef.current.consume(params);
        consumersRef.current.set(consumer.id, consumer);
        resolve(consumer);
      });
    });
  }, [socket]);

  const toggleMic = useCallback(async (enabled) => {
    const audioProducer = producersRef.current.get('audio');
    if (!audioProducer) return;
    if (enabled) {
      audioProducer.resume();
      socket.emit('resume-producer', { producerId: audioProducer.id }, () => {});
    } else {
      audioProducer.pause();
      socket.emit('pause-producer', { producerId: audioProducer.id }, () => {});
    }
    localStream?.getAudioTracks().forEach(t => (t.enabled = enabled));
  }, [socket, localStream]);

  const toggleCamera = useCallback(async (enabled) => {
    const videoProducer = producersRef.current.get('video');
    if (!videoProducer) return;
    if (enabled) {
      videoProducer.resume();
      socket.emit('resume-producer', { producerId: videoProducer.id }, () => {});
    } else {
      videoProducer.pause();
      socket.emit('pause-producer', { producerId: videoProducer.id }, () => {});
    }
    localStream?.getVideoTracks().forEach(t => (t.enabled = enabled));
  }, [socket, localStream]);

  const startScreenShare = useCallback(async () => {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const track = stream.getVideoTracks()[0];
    setScreenStream(stream);
    const producer = await sendTransportRef.current.produce({ track, appData: { share: true } });
    producersRef.current.set('screen', producer);
    track.addEventListener('ended', () => stopScreenShare());
    return producer;
  }, []);

  const stopScreenShare = useCallback(async () => {
    const producer = producersRef.current.get('screen');
    if (producer) {
      socket.emit('pause-producer', { producerId: producer.id }, () => {});
      producer.close();
      producersRef.current.delete('screen');
    }
    screenStream?.getTracks().forEach(t => t.stop());
    setScreenStream(null);
  }, [socket, screenStream]);

  const cleanup = useCallback(() => {
    localStream?.getTracks().forEach(t => t.stop());
    screenStream?.getTracks().forEach(t => t.stop());
    sendTransportRef.current?.close();
    recvTransportRef.current?.close();
    producersRef.current.clear();
    consumersRef.current.clear();
    setLocalStream(null);
    setScreenStream(null);
  }, [localStream, screenStream]);

  return {
    device: deviceRef,
    localStream,
    screenStream,
    initDevice,
    createSendTransport,
    createRecvTransport,
    startCamera,
    produceTrack,
    consumeTrack,
    toggleMic,
    toggleCamera,
    startScreenShare,
    stopScreenShare,
    cleanup
  };
}
