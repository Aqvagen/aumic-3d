/* ══════════════════════════════════════════════════════════════════════════
   src/engine/audio.js · синтез звука на Web Audio (без файлов).
   Фабрика: createAudio(volumeOf) знает громкость из настроек (params.vol
   в src/engine.js) через геттер — сам движок сюда не импортируется.
   Разблокировка контекста по первому вводу и пауза на скрытой вкладке
   навешиваются здесь же. Событие 'sfx' из шины (src/core.js) играет звук.
   ══════════════════════════════════════════════════════════════════════════ */
import { Bus } from '../core.js';

export function createAudio(volumeOf) {
  const vol = () => {
    const v = Number(volumeOf && volumeOf());
    return Number.isFinite(v) ? v : 1;
  };

  const Audio = {
    ctx: null, master: null, ready: false, enabled: true, noise: null,
    init() {
      if (this.ready) return;
      try { const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx; this.master = c.createGain(); this.master.gain.value = this.enabled ? .5 * vol() : 0; this.master.connect(c.destination);
      const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = nb;
      const amb = c.createGain(); amb.gain.value = .05; amb.connect(this.master);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 210; lp.connect(amb);
      for (const f of [50, 56.5]) { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = c.createGain(); g.gain.value = .5; o.connect(g); g.connect(lp); o.start(); }
      const ns = c.createBufferSource(); ns.buffer = nb; ns.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = .6;
      const ng = c.createGain(); ng.gain.value = .013; ns.connect(bp); bp.connect(ng); ng.connect(this.master); ns.start();
      this.ready = true;
    },
    toggle() {
      this.enabled = !this.enabled;
      if (this.enabled) { this.init(); this.ctx?.resume(); }
      if (this.master) this.master.gain.linearRampToValueAtTime(this.enabled ? .5 * vol() : 0, this.ctx.currentTime + .15);
      return this.enabled;
    },
    volume(v) { if (this.master && this.enabled) this.master.gain.linearRampToValueAtTime(.5 * v, this.ctx.currentTime + .1); },
    burst(f, dur, gain, type = 'bandpass') {
      if (!this.ready || !this.enabled) return;
      const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
      const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f;
      const g = c.createGain(); g.gain.setValueAtTime(gain, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + dur);
      s.connect(fl); fl.connect(g); g.connect(this.master); s.start(); s.stop(c.currentTime + dur + .02);
    },
    tone(f, dur, gain, type = 'sine', delay = 0) {
      if (!this.ready || !this.enabled) return;
      const c = this.ctx, t = c.currentTime + delay;
      const o = c.createOscillator(); o.type = type; o.frequency.value = f;
      const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + dur);
      o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + .02);
    },
    play(n) {
      switch (n) {
        case 'step': this.burst(330, .09, .18); break;
        case 'beep': this.tone(920, .06, .08); break;
        case 'blip': this.tone(1500, .025, .04, 'square'); break;
        case 'chord': this.tone(523.25, .5, .09); this.tone(783.99, .6, .08, 'sine', .09); break;
        case 'arpeggio': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, .4, .08, 'sine', i * .11)); break;
        case 'whoosh': this.burst(600, .6, .16, 'lowpass'); break;
        case 'shutter': this.burst(2400, .06, .18, 'highpass'); break;
        case 'hit': this.burst(180, .12, .22, 'lowpass'); this.tone(110, .1, .1, 'square'); break;
        /* бой: выстрел — щелчок + короткий тон; промах — whoosh и тон вниз;
           крит — выше тоном; падение/смерть — низкий тон вниз + burst */
        case 'shot': this.burst(1500, .08, .2, 'highpass'); this.tone(220, .07, .09, 'square'); break;
        case 'miss': this.burst(620, .12, .08, 'bandpass'); this.tone(520, .07, .05); this.tone(330, .12, .05, 'sine', .06); break;
        case 'crit': this.burst(2400, .1, .26, 'highpass'); this.tone(660, .1, .14, 'square'); this.tone(990, .12, .1, 'square', .05); break;
        case 'death': this.tone(280, .16, .12, 'sawtooth'); this.tone(110, .42, .14, 'sawtooth', .12); this.burst(220, .32, .18, 'lowpass'); break;
        case 'siren': this.tone(660, .4, .07, 'square'); break;
        case 'charge': this.tone(220, .5, .08, 'sawtooth'); this.tone(880, .5, .06, 'sine', .2); break;
        case 'deny': this.tone(180, .18, .1, 'square'); break;
        default: this.tone(880, .05, .06);
      }
    }
  };

  Bus.on('sfx', n => Audio.play(n));

  let unlocked = false;
  const unlock = () => {
    if (unlocked) return;
    unlocked = true;
    if (Audio.enabled) { Audio.init(); Audio.ctx?.resume(); }
  };
  addEventListener('pointerdown', unlock);
  addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', () => {
    if (!Audio.ctx) return;
    document.hidden ? Audio.ctx.suspend() : Audio.enabled && Audio.ctx.resume();
  });
  return Audio;
}
