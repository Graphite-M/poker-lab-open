/*
 * Apache-2.0 code adapted from LEM Poker Lite Macro R3 3.0.0-r3,
 * Copyright 2026 Jakub Paciorkowski. This detector implementation is kept
 * unchanged; its use in the public R9 session is documented in ATTRIBUTION.md.
 */
export const thresholds = [3.25,3.75,4.25,4.75,5.25,5.75,6.25];
const windows = [64,128,256,512];

export interface Signal { score:number; dimension:number; direction:number; window:number; oldEvents:number; oldTrials:number; newEvents:number; newTrials:number }
const empty = ():Signal => ({score:0,dimension:-1,direction:0,window:0,oldEvents:0,oldTrials:0,newEvents:0,newTrials:0});

export class Evidence {
  private total = new Float64Array(6);
  private snapshots = new Float64Array(65*6);
  private hands = 0;

  observe(delta: number[]): Signal | undefined {
    this.hands++;
    for(let i=0;i<6;i++) this.total[i]+=delta[i];
    if(this.hands%8!==0) return;
    const step=this.hands/8;
    let best=empty();
    for(const window of windows) {
      if(this.hands-window<128) continue;
      const start=((step-window/8)%65)*6;
      for(let j=0;j<3;j++) {
        const oldTrials=this.snapshots[start+3+j], newTrials=this.total[3+j]-oldTrials;
        if(oldTrials<16 || newTrials<16) continue;
        const oldEvents=this.snapshots[start+j], newEvents=this.total[j]-oldEvents;
        const difference=newEvents/newTrials-oldEvents/oldTrials;
        if(Math.abs(difference)<.08) continue;
        const pooled=(this.total[j]+.5)/(this.total[j+3]+1);
        const score=Math.abs(difference)/Math.sqrt(pooled*(1-pooled)*(1/oldTrials+1/newTrials));
        if(score>best.score) best={score,dimension:j,direction:Math.sign(difference),window,oldEvents,oldTrials,newEvents,newTrials};
      }
    }
    this.snapshots.set(this.total,(step%65)*6);
    return best;
  }
}

export class Gate {
  active=false;
  private previous=-1;
  private quiet=0;
  constructor(readonly threshold:number) {}
  observe(signal:Signal | undefined): 'enter'|'exit'|undefined {
    if(!signal) return;
    if(this.active) {
      this.quiet=signal.score<1.8 ? this.quiet+1 : 0;
      if(this.quiet>=4) {
        this.active=false;
        this.quiet=0;
        this.previous=-1;
        return 'exit';
      }
      return undefined;
    }
    const code=signal.score>=this.threshold ? 2*signal.dimension+Number(signal.direction>0) : -1;
    if(code>=0 && code===this.previous) {
      this.active=true;
      this.previous=-1;
      this.quiet=0;
      return 'enter';
    }
    this.previous=code;
    return undefined;
  }
}
