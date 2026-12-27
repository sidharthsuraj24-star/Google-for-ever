// Procedural Web Audio rally engine, turbo flutter, snow/ice tire crunch, and alpine wind.

export class RallyAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.started = false;
  }

  start() {
    if (this.started || !this.enabled) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
      const master = this.ctx.createGain();
      master.gain.value = 0.22;
      master.connect(this.ctx.destination);
      this.master = master;

      // Engine twin-oscillator boxer rumble
      this.oscA = this.ctx.createOscillator();
      this.oscB = this.ctx.createOscillator();
      this.oscA.type = 'sawtooth';
      this.oscB.type = 'triangle';
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 320;
      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0.16;

      this.oscA.connect(this.engineFilter);
      this.oscB.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(master);
      this.oscA.start();
      this.oscB.start();

      // White noise buffer shared by tire snow/ice skid + alpine wind
      const len = this.ctx.sampleRate * 2;
      const noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      this.skidSrc = this.ctx.createBufferSource();
      this.skidSrc.buffer = noiseBuf;
      this.skidSrc.loop = true;
      this.skidFilter = this.ctx.createBiquadFilter();
      this.skidFilter.type = 'bandpass';
      this.skidFilter.frequency.value = 1100;
      this.skidFilter.Q.value = 1.6;
      this.skidGain = this.ctx.createGain();
      this.skidGain.gain.value = 0.0;
      this.skidSrc.connect(this.skidFilter);
      this.skidFilter.connect(this.skidGain);
      this.skidGain.connect(master);
      this.skidSrc.start();

      this.windSrc = this.ctx.createBufferSource();
      this.windSrc.buffer = noiseBuf;
      this.windSrc.loop = true;
      this.windFilter = this.ctx.createBiquadFilter();
      this.windFilter.type = 'lowpass';
      this.windFilter.frequency.value = 360;
      this.windGain = this.ctx.createGain();
      this.windGain.gain.value = 0.05;
      this.windSrc.connect(this.windFilter);
      this.windFilter.connect(this.windGain);
      this.windGain.connect(master);
      this.windSrc.start();

      this.started = true;
    } catch {
      this.started = false;
    }
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(on ? 0.22 : 0.0, this.ctx.currentTime, 0.06);
    }
    if (on && !this.started) this.start();
  }

  update(car) {
    if (!this.started || !this.ctx) return;
    if (this.ctx.state === 'suspended' && this.enabled) {
      this.ctx.resume().catch(() => {});
    }
    const now = this.ctx.currentTime;
    const baseFreq = 52 + car.rpm * 145 + (car.boosting ? 28 : 0);
    this.oscA.frequency.setTargetAtTime(baseFreq, now, 0.05);
    this.oscB.frequency.setTargetAtTime(baseFreq * 1.495, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(220 + car.rpm * 950 + (car.boosting ? 500 : 0), now, 0.05);
    this.engineGain.gain.setTargetAtTime(0.11 + car.rpm * 0.14, now, 0.05);

    const driftIntensity = car.drifting ? Math.min(1, Math.abs(car.slipAngle) * 1.7) : 0;
    const surfFreq = car.surface === 'ice' ? 2100 : car.surface === 'tarmac' ? 1450 : 880;
    this.skidFilter.frequency.setTargetAtTime(surfFreq, now, 0.08);
    this.skidGain.gain.setTargetAtTime(driftIntensity * 0.28 + (car.surface === 'powder' ? Math.min(0.14, car.speed * 0.004) : 0), now, 0.06);
    this.windGain.gain.setTargetAtTime(0.03 + Math.min(0.14, car.speed * 0.0028), now, 0.12);
  }
}
