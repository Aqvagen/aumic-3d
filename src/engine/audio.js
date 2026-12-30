/* ══════════════════════════════════════════════════════════════════════════
   src/engine/audio.js · синтез звука на Web Audio (без файлов).
   Фабрика: createAudio(volumeOf) знает громкость из настроек (params.vol
   в src/engine.js) через геттер — сам движок сюда не импортируется.
   Разблокировка контекста по первому вводу и пауза на скрытой вкладке
   навешиваются здесь же. Событие 'sfx' из шины (src/core.js) играет звук.
   ══════════════════════════════════════════════════════════════════════════ */
import { Bus, State } from '../core.js';
import { createCombatSound } from './combat-sfx.js';
import { createFoleySound } from './foley-sfx.js';

// Provisional room voicing, using only the existing persistent ventilation graph.
// loc_main and unrelated rooms retain their original mix.
const ROOM_AMBIENCE=Object.freeze({
  loc_main:Object.freeze({hum:.05,noise:.013,lowpass:210,bandpass:400}),
  loc_corridor:Object.freeze({hum:.034,noise:.009,lowpass:165,bandpass:300}),
  loc_medbay:Object.freeze({hum:.028,noise:.012,lowpass:190,bandpass:480})
});
const roomAmbience=id=>ROOM_AMBIENCE[id]||ROOM_AMBIENCE.loc_main;
export function createAudio(volumeOf) {
  const vol = () => {
    const v = Number(volumeOf && volumeOf());
    return Number.isFinite(v) ? Math.max(0,Math.min(1,v)) : 1;
  };

  // Only one-shots belong here; the persistent ventilation graph is never
  // stopped/recreated on hide, mute or room traversal.
  const transient = new Map();
  let ambience=null;
  const setRoomAmbience=(id,immediate=false)=>{
    if(!ambience||ambience.room===id&&!immediate)return;
    const next=roomAmbience(id),now=Audio.ctx.currentTime;
    ambience.room=id;
    const ramp=(param,value)=>{
      if(immediate){param.value=value;return;}
      if(typeof param.cancelAndHoldAtTime==='function')param.cancelAndHoldAtTime(now);
      else if(typeof param.cancelScheduledValues==='function'){param.cancelScheduledValues(now);param.setValueAtTime(param.value,now);}
      param.linearRampToValueAtTime(value,now+.35);
    };
    ramp(ambience.hum.gain,next.hum);ramp(ambience.noise.gain,next.noise);
    ramp(ambience.lowpass.frequency,next.lowpass);ramp(ambience.bandpass.frequency,next.bandpass);
  };
  // One-metre reference distance, standard inverse-distance amplitude. No
  // amplification near the source; only door and locker local one-shots opt in.
  const environmentalGain=(n,options)=>{
    if(n!=='door_open'&&n!=='locker_open'&&n!=='whoosh')return 1;
    const d=options?.environmentalDistance;
    return Number.isFinite(d)&&d>=0?1/Math.max(1,d):1;
  };
  const audible = () => Audio.ready && Audio.enabled && vol()>0 && !document.hidden;
  const track = (source,...nodes) => {
    const cleanup = () => {
      if (!transient.delete(source)) return;
      for (const node of [source,...nodes]) { try { node.disconnect(); } catch {} }
    };
    transient.set(source,cleanup);
    source.onended=cleanup;
  };

  const Audio = {
    ctx: null, master: null, ready: false, enabled: true, noise: null, combat: null, foley: null,
    init() {
      if (this.ready) return;
      try { const AC = window.AudioContext || window.webkitAudioContext; this.ctx = new AC(); } catch (e) { return; }
      const c = this.ctx; this.master = c.createGain(); this.master.gain.value = this.enabled ? .5 * vol() : 0; this.master.connect(c.destination); this.combat=createCombatSound(c,this.master); this.foley=createFoleySound(c,this.master);
      const nb = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; this.noise = nb;
      const amb = c.createGain(); amb.gain.value = .05; amb.connect(this.master);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 210; lp.connect(amb);
      for (const f of [50, 56.5]) { const o = c.createOscillator(); o.type = 'sine'; o.frequency.value = f; const g = c.createGain(); g.gain.value = .5; o.connect(g); g.connect(lp); o.start(); }
      const ns = c.createBufferSource(); ns.buffer = nb; ns.loop = true;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 400; bp.Q.value = .6;
      const ng = c.createGain(); ng.gain.value = .013; ns.connect(bp); bp.connect(ng); ng.connect(this.master); ns.start();
      ambience={hum:amb,noise:ng,lowpass:lp,bandpass:bp,room:null};
      setRoomAmbience(State.player?.location,true);
      this.ready = true;
    },
    stopTransients() {
      this.combat?.stop(); this.foley?.stop();
      // stop() replaces the originally scheduled endpoint. Disconnect now,
      // rather than waiting for an onended event from a suspended context.
      for (const [source,cleanup] of [...transient]) {
        try { source.stop(); } catch {}
        cleanup();
      }
    },
    toggle() {
      this.enabled = !this.enabled;
      if (this.enabled) { if (!document.hidden) { this.init(); this.ctx?.resume(); } }
      else { this.stopTransients(); }
      if (this.master) this.master.gain.linearRampToValueAtTime(this.enabled ? .5 * vol() : 0, this.ctx.currentTime + .15);
      return this.enabled;
    },
    volume(v) {
      const level=Math.max(0,Math.min(1,Number(v)||0));
      if (level===0) this.stopTransients();
      if (this.master && this.enabled) this.master.gain.linearRampToValueAtTime(.5 * level, this.ctx.currentTime + .1);
    },
    burst(f, dur, gain, type = 'bandpass') {
      if (!audible()) return;
      const c = this.ctx, s = c.createBufferSource(); s.buffer = this.noise;
      const fl = c.createBiquadFilter(); fl.type = type; fl.frequency.value = f;
      const g = c.createGain(); g.gain.setValueAtTime(gain, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + dur);
      s.connect(fl); fl.connect(g); g.connect(this.master); track(s,fl,g); s.start(); s.stop(c.currentTime + dur + .02);
    },
    tone(f, dur, gain, type = 'sine', delay = 0) {
      if (!audible()) return;
      const c = this.ctx, t = c.currentTime + delay;
      const o = c.createOscillator(); o.type = type; o.frequency.value = f;
      const g = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + dur);
      o.connect(g); g.connect(this.master); track(o,g); o.start(t); o.stop(t + dur + .02);
    },
    play(n, options) {
      if (!audible()) return;
      const environmentalScale=environmentalGain(n,options);
      if(this.combat.play(n,options)||this.foley?.play(n,environmentalScale,options?.foleySource))return;
      switch (n) {
        case 'masklink_handshake': break; // Missing/undecoded cue is intentionally silent.
        case 'step': this.burst(330, .09, .18); break;
        case 'beep': this.tone(920, .06, .08); break;
        case 'blip': this.tone(1500, .025, .04, 'square'); break;
        case 'chord': this.tone(523.25, .5, .09); this.tone(783.99, .6, .08, 'sine', .09); break;
        case 'arpeggio': [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, .4, .08, 'sine', i * .11)); break;
        case 'door_open':
        case 'whoosh': this.burst(600, .6, .16*environmentalScale, 'lowpass'); break;
        case 'locker_open': this.burst(2400, .06, .18*environmentalScale, 'highpass'); break;
        case 'shutter': this.burst(2400, .06, .18, 'highpass'); break;
        /* бой: выстрел — щелчок + короткий тон; промах — whoosh и тон вниз;
           крит — выше тоном; падение/смерть — низкий тон вниз + burst */
        case 'siren': this.tone(660, .4, .07, 'square'); break;
        case 'charge': this.tone(220, .5, .08, 'sawtooth'); this.tone(880, .5, .06, 'sine', .2); break;
        default: this.tone(880, .05, .06);
      }
    }
  };

  Bus.on('sfx', n => Audio.play(n));
  // EnterLocation is committed state; same-room restores do not create extra sources.
  Bus.on('location', ({id}={}) => setRoomAmbience(id));
  Bus.on('loaded', () => setRoomAmbience(State.player?.location));

  let unlocked = false;
  const unlock = () => {
    if (unlocked || document.hidden) return;
    unlocked = true;
    if (Audio.enabled) { Audio.init(); Audio.ctx?.resume(); }
  };
  addEventListener('pointerdown', unlock);
  addEventListener('keydown', unlock);
  document.addEventListener('visibilitychange', () => {
    if (!Audio.ctx) return;
    if (document.hidden) { Audio.stopTransients(); Audio.ctx.suspend(); }
    else if (Audio.enabled) Audio.ctx.resume();
  });
  return Audio;
}
