(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RoC = root.RoC || {};
    root.RoC.NETWORK = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  class OnlineClient {
    constructor() {
      this.roomCode = null;
      this.myPlayerId = null;
      this.eventSource = null;
      this.onStateUpdate = null;
      this.onStatusChange = null;
      this.supported = typeof window !== 'undefined' && window.location && window.location.protocol.startsWith('http');
    }

    async checkServer() {
      if (!this.supported) return false;
      try {
        const res = await fetch('/api/health');
        return res.ok;
      } catch {
        return false;
      }
    }

    async createRoom(initialState) {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: initialState }),
      });
      if (!res.ok) throw new Error('Could not create online room');
      const data = await res.json();
      this.roomCode = data.code;
      this.subscribe(data.code);
      return data;
    }

    async fetchRoom(code) {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code.toUpperCase())}`);
      if (!res.ok) throw new Error('Room not found');
      const data = await res.json();
      this.roomCode = data.code;
      this.subscribe(data.code);
      return data;
    }

    async pushState(state) {
      if (!this.roomCode) return null;
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomCode)}/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state }),
      });
      if (!res.ok) throw new Error('Failed to sync turn');
      return res.json();
    }

    async submitHordeDefense(raidId, playerId, mashCount, consume) {
      if (!this.roomCode) return null;
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomCode)}/horde-defense`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raidId, playerId, mashCount, consume }),
      });
      if (!res.ok) throw new Error('Failed to submit horde defense');
      return res.json();
    }

    subscribe(code) {
      this.disconnect();
      if (!this.supported) return;
      this.roomCode = code;
      this.eventSource = new EventSource(`/api/rooms/${encodeURIComponent(code)}/events`);
      this.eventSource.onopen = () => {
        if (this.onStatusChange) this.onStatusChange('connected');
      };
      this.eventSource.onmessage = (evt) => {
        try {
          const payload = JSON.parse(evt.data);
          if (payload.state && this.onStateUpdate) {
            this.onStateUpdate(payload.state);
          }
        } catch {
          // ignore keepalive
        }
      };
      this.eventSource.onerror = () => {
        if (this.onStatusChange) this.onStatusChange('reconnecting');
      };
    }

    disconnect() {
      if (this.eventSource) {
        this.eventSource.close();
        this.eventSource = null;
      }
    }

    getShareUrl() {
      if (!this.supported || !this.roomCode) return '';
      const url = new URL(window.location.href);
      url.searchParams.set('room', this.roomCode);
      return url.toString();
    }
  }

  return { OnlineClient };
});
