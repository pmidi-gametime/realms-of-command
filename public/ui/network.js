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
      this.clientId = this.getOrCreateClientId();
      this.lastVersion = 0;
      this._pushing = false;
      this._pendingBody = null;
      this._pendingResolvers = [];
    }

    getOrCreateClientId() {
      try {
        if (typeof sessionStorage !== 'undefined') {
          let id = sessionStorage.getItem('roc_client_id');
          if (!id) {
            id = `c_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
            sessionStorage.setItem('roc_client_id', id);
          }
          return id;
        }
      } catch {}
      return `c_${Math.random().toString(36).slice(2, 10)}`;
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

    async createRoom(initialState, hostPlayerId) {
      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state: initialState,
          clientId: this.clientId,
          hostPlayerId: hostPlayerId || null,
        }),
      });
      if (!res.ok) throw new Error('Could not create online room');
      const data = await res.json();
      this.roomCode = data.code;
      if (typeof data.version === 'number') this.lastVersion = data.version;
      this.subscribe(data.code);
      return data;
    }

    async fetchRoom(code) {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code.toUpperCase())}`);
      if (!res.ok) throw new Error('Room not found');
      const data = await res.json();
      this.roomCode = data.code;
      if (typeof data.version === 'number') this.lastVersion = data.version;
      this.subscribe(data.code);
      return data;
    }

    async pushState(state) {
      if (!this.roomCode) return null;
      // Snapshot synchronously so queued/rapid actions (e.g. move -> attack) never race out of order
      const body = JSON.stringify({ state, clientId: this.clientId });
      if (this._pushing) {
        this._pendingBody = body;
        return new Promise((resolve, reject) => {
          this._pendingResolvers.push({ resolve, reject });
        });
      }
      this._pushing = true;
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomCode)}/state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        if (!res.ok) throw new Error('Failed to sync turn');
        const data = await res.json();
        if (typeof data.version === 'number') {
          this.lastVersion = Math.max(this.lastVersion || 0, data.version);
        }
        return data;
      } finally {
        this._pushing = false;
        this._flushPendingPush();
      }
    }

    async _flushPendingPush() {
      if (this._pushing || !this._pendingBody || !this.roomCode) return;
      const body = this._pendingBody;
      const resolvers = this._pendingResolvers.splice(0, this._pendingResolvers.length);
      this._pendingBody = null;
      this._pushing = true;
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomCode)}/state`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body,
        });
        if (!res.ok) throw new Error('Failed to sync turn');
        const data = await res.json();
        if (typeof data.version === 'number') {
          this.lastVersion = Math.max(this.lastVersion || 0, data.version);
        }
        for (const r of resolvers) r.resolve(data);
      } catch (err) {
        for (const r of resolvers) r.reject(err);
      } finally {
        this._pushing = false;
        if (this._pendingBody) this._flushPendingPush();
      }
    }

    async submitHordeDefense(raidId, playerId, mashCount, consume) {
      if (!this.roomCode) return null;
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomCode)}/horde-defense`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ raidId, playerId, mashCount, consume, clientId: this.clientId }),
      });
      if (!res.ok) throw new Error('Failed to submit horde defense');
      const data = await res.json();
      if (typeof data.version === 'number') {
        this.lastVersion = Math.max(this.lastVersion || 0, data.version);
      }
      return data;
    }

    async claimSeat(playerId, takeOverBot) {
      if (!this.roomCode) return null;
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.roomCode)}/claim-seat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerId,
          clientId: this.clientId,
          takeOverBot: Boolean(takeOverBot),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Could not claim seat');
      }
      if (typeof data.version === 'number') {
        this.lastVersion = Math.max(this.lastVersion || 0, data.version);
      }
      return data;
    }

    subscribe(code) {
      this.disconnect();
      if (!this.supported) return;
      this.roomCode = code;
      this.eventSource = new EventSource(`/api/rooms/${encodeURIComponent(code)}/events?clientId=${encodeURIComponent(this.clientId)}`);
      this.eventSource.onopen = () => {
        if (this.onStatusChange) this.onStatusChange('connected');
      };
      this.eventSource.onmessage = (evt) => {
        try {
          const payload = JSON.parse(evt.data);
          if (this.onStateUpdate && (payload.state || payload.type === 'presence' || payload.seats || payload.presence)) {
            this.onStateUpdate(payload.state || null, payload);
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
