/*
 * Adapted from LEM Poker Lite Macro R3 3.0.0-r3 (Apache-2.0).
 * Changes: imports bind to this public app's primitives; finish accepts the
 * actual table size so public action histories work on 2–9 seats.
 * Copyright 2026 Jakub Paciorkowski; see LICENSE and ATTRIBUTION.md.
 */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- retained from the licensed, tested R3 implementation. */
import { createRng } from '../../../core/cards';
import { handStrength } from '../../bots';
import type { DecisionView, PlayerAction, LoggedAction } from '../../engine';

import { decisionGame, type PlanColumn } from './game';
export type Mode = 'r3' | 'pure' | 'bayes';
type Response = [number, number, number]; // fold, call, raise
type Hypothesis = { fold: number; price: number; response: number };
type Context = { relativeSize: number; street: number; multiway: boolean; pressure: number };
type Option = { action: PlayerAction; size: number };
export interface CandidateValue {
  allowed:boolean; cost:number; information:number; shaping:number; interaction:number;
  entropy:number; witnesses:number; macro:number; micro:number;
}
export interface ChoiceSet {
  candidates: ReadonlyArray<Option>; scores: ReadonlyArray<CandidateValue>; immediate:readonly number[];
  greedyIndex:number; microIndex:number; macroIndex:number; defaultIndex:number;
  lastCompletedHand:number; pot:number; capChips:number; equity:number; random01:number;
}
export type ChoiceOverride = (choice:ChoiceSet)=>number;
const hypotheses: Hypothesis[] = [];
for (const fold of [-1.15, 0, 1.15]) {
  for (const price of [0.55, 1.75]) {
    for (const response of [-1.65, 0, 1.65]) hypotheses.push({ fold, price, response });
  }
}
const clamp = (x: number, lo=0, hi=1) => Math.min(hi, Math.max(lo,x));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const streetIndex = (s:string) => ['preflop','flop','turn','river'].indexOf(s);
const sizes = [0, 0.33, 0.67, 1];
const modelCount = hypotheses.length;
const uniform = () => hypotheses.map(() => 1 / modelCount);
const entropy = (w:number[]) => -w.reduce((s,x) => s+(x>0?x*Math.log(x):0),0);
function response(model:Hypothesis, c:Context):Response {
  const logPrice = Math.log(Math.max(0.08,c.relativeSize)/0.60);
  const fold = sigmoid(model.fold + model.price*logPrice + model.response*c.pressure
    + (c.street-2)*0.16 + (c.multiway?0.25:0));
  const raiseIfContinuing = sigmoid(-1.72 - 0.32*model.fold - 0.25*logPrice - 0.47*model.response*c.pressure);
  return [fold,(1-fold)*(1-raiseIfContinuing),(1-fold)*raiseIfContinuing];
}
// Net continuation value per current pot from this decision. Calls and raises select
// stronger ranges. This one-street surrogate is deliberately separate from measured hand payoffs.
function betValue(s:number, share:number, r:Response) {
  if(s===0)return share;
  const called = clamp(share - (1-share)*(r[0]+0.5*r[2])*0.44);
  const raised = clamp(share - (1-share)*0.48);
  const nextSize = Math.min(3*s,2.5);
  const afterRaise = Math.max(-s, raised*(1+2*nextSize)-nextSize);
  return r[0]+r[1]*(called*(1+2*s)-s)+r[2]*afterRaise;
}
function average(w:number[], values:number[]) {
  let total=0; for(let m=0;m<w.length;m++)total+=w[m]!*values[m]!; return total;
}
function best(values:number[]) {
  let winner=0;for(let i=1;i<values.length;i++)if(values[i]!>values[winner]!+1e-12)winner=i;
  return winner;
}
function posteriorBranches(w:number[], rows:Response[]) {
  const branches=[];
  for(let r=0;r<3;r++){
    const raw=w.map((wm,i)=>wm*rows[i]![r]!);
    const probability=raw.reduce((s,x)=>s+x,0);
    branches.push({p:probability,w:raw.map(x=>x/probability)});
  }
  return branches;
}
type FutureCase = {equity:number; street:number};
type PayoffGrid = number[][][];
function futureGrid(bank:FutureCase[], pressure:number):PayoffGrid {
  return bank.map(ref=>sizes.map(s=>hypotheses.map(m=> s===0?ref.equity:betValue(s,ref.equity,
    response(m,{relativeSize:s,street:ref.street,multiway:false,pressure})))));
}
function optimized(grid:PayoffGrid, w:number[]) {
  const actionIndices:number[]=[];
  let total=0;
  for(const situation of grid){
    const ev=situation.map(values=>average(w,values)),idx=best(ev);
    actionIndices.push(idx); total+=ev[idx]!;
  }
  return {value:total/grid.length,actionIndices};
}
function options(view:DecisionView,base:PlayerAction):Option[]{
  const result:Option[]=[{action:{type:'check'},size:0}];
  const amounts=[...sizes.slice(1).map(s=>Math.round(s*view.pot)),...(base.type==='bet'?[base.to!]:[])];
  for(const amount of amounts){
    const to=clamp(amount,view.legal.minRaiseTo,view.legal.maxRaiseTo);
    if(!result.some(x=>x.action.to===to))result.push({action:{type:'bet',to},size:(to-view.streetBet)/view.pot});
  }
  return result;
}
const fixedRef = [{equity:.17,street:1},{equity:.41,street:2},{equity:.58,street:2},{equity:.78,street:3}];
const impulse=(s:number)=>clamp(Math.log1p(s*2)/Math.log(3),0,1.35);
const identical=(a:PlayerAction,b:PlayerAction)=>a.type===b.type && a.to===b.to;
export function createLearner(mode:Mode){
  let firstMixed:ReturnType<typeof decisionGame>|null=null;
  const robust={mixedDecisions:0,strictImprovement:0,worstGap:0,actualDifferentPure:0,actualDifferentBayes:0,sumGuaranteedReduction:0};
  let weights=uniform(), ownPressure=0, fieldPressure=0, creditChips=10, lastHand=-1;
  let trace:Record<string,unknown>|null=null;
  const previousEquity:FutureCase[]=[];
  let replaceAt=0;
  const stats={eligible:0,changedFromBase:0,interventions:0,modeledSpendChips:0,observations:0,nll:0,brier:0,
    ownResponses:0, fieldResponses:0,changedByShaping:0,changedByInformation:0, budgetViolations:0,
    opportunityCapChips:0,eligibleBets:0,escrowIssuedChips:10, maxStepMs:0, pressureSamples:0};
  function doseContrast(own:number, field:number){
    return clamp(own-field,-1.35,1.35);
  }
  function updateObservation(outcome:number, c:Context, own:boolean){
    // A small transition to the population prior allows a previously rejected style to return.
    const prior=weights.map(x=>.984*x+.016/modelCount);
    const rows=hypotheses.map(m=>response(m,c));
    const predictive:[number,number,number]=[0,0,0];
    for(let j=0;j<3;j++)predictive[j]=average(prior,rows.map(x=>x[j]!));
    stats.nll-=Math.log(Math.max(1e-10,predictive[outcome]!));
    for(let j=0;j<3;j++)stats.brier+=(predictive[j]!-Number(j===outcome))**2;
    stats.observations++;
    if(own)stats.ownResponses++;else stats.fieldResponses++;
    weights=prior.map((w,i)=>w*rows[i]![outcome]!/predictive[outcome]!);
  }
  return {
    choose(view:DecisionView, targetSeat:number, nextSeat:number|null, base:PlayerAction, random01:number):PlayerAction{
      trace=null;
      if(view.street==='preflop'||view.opponents!==1||nextSeat!==targetSeat||!view.legal.canCheck||
        !view.legal.canRaise||view.currentBet!==0||view.pot<=0||(base.type!=='bet'&&base.type!=='check'))return base;
      const started=performance.now();
      stats.eligible++;
      const added=Math.min(15-creditChips,0.60);
      creditChips+=added;stats.escrowIssuedChips+=added;
      // Deterministic from the observer's cards and public board. Exploration uses a separate stream.
      const seed=[...view.hole,...view.board].reduce((a,c)=>Math.imul(a^c,16777619)>>>0,2166136261);
      const equity=handStrength(view,createRng(seed),64);
      const candidates=options(view,base),street=streetIndex(view.street);
      const p0=doseContrast(.988*ownPressure,.988*fieldPressure);
      const nowP=doseContrast(ownPressure,fieldPressure);
      const bank=previousEquity.length>=4 ? previousEquity : fixedRef;
      const refGrid=futureGrid(bank,p0), habitual=optimized(refGrid,weights);
      const immediate:number[]=[], predicted:Response[][]=[];
      for(const opt of candidates){
        const rows=hypotheses.map(m=>response(m,{relativeSize:opt.size,street,multiway:false,pressure:nowP}));
        predicted.push(rows);
        immediate.push(average(weights,rows.map(r=>betValue(opt.size,equity,r))));
      }
      const greedyIndex=best(immediate), h0=entropy(weights), horizon=4;
      const cap=Math.min(.02*view.pot,creditChips);
      stats.opportunityCapChips+=cap;
      const columns=new Map<number,PlanColumn>();
      const values=candidates.map((opt,i)=>{
        const cost=Math.max(0,(immediate[greedyIndex]!-immediate[i]!)*view.pot);
        if(cost>cap+1e-9)return {allowed:false,cost,information:0,shaping:0,interaction:0,entropy:0,witnesses:0,macro:-Infinity,micro:-Infinity};
        const branches=opt.size===0 ? [{p:1,w:weights}] : posteriorBranches(weights,predicted[i]!);
        // Each branch is evaluated twice on the *same* previously encountered decision bank.
        // Holding either the observer's belief or the target's exposure fixed identifies
        // a four-cell model decomposition, without claiming observed causal effects.
        const newPressure=opt.size===0?p0:doseContrast(.988*(.80*ownPressure+.30*impulse(opt.size)),.988*fieldPressure);
        const shifted=opt.size===0?refGrid:futureGrid(bank,newPressure);
        const shiftedPrior=opt.size===0?habitual:optimized(shifted,weights);
        const plan:PlanColumn={immediate:predicted[i]!.map(r=>betValue(opt.size,equity,r)),grid:shifted,branches:[]};
        columns.set(i,plan);
        let fixedAfter=0,jointAfter=0,residualEntropy=0,witnesses=0;
        for(const branch of branches){
          const cold=optimized(refGrid,branch.w), exposed=opt.size===0?cold:optimized(shifted,branch.w);
          const r=plan.branches.length;
          plan.branches.push({likelihood:opt.size===0?weights.map(()=>1):predicted[i]!.map(row=>row[r]!),futureMoves:exposed.actionIndices});
          fixedAfter+=branch.p*cold.value; jointAfter+=branch.p*exposed.value;
          residualEntropy+=branch.p*entropy(branch.w);
          witnesses+=exposed.actionIndices.filter((x,k)=>x!==habitual.actionIndices[k]).length;
        }
        const information=fixedAfter-habitual.value,shaping=shiftedPrior.value-habitual.value;
        const interaction=jointAfter-shiftedPrior.value-information;
        // Expected impact of the next pressure encounter decays before the next comparable opportunity.
        return {allowed:true,cost,information,shaping,interaction,entropy:Math.max(0,h0-residualEntropy),witnesses,
          macro:immediate[i]!+horizon*(information+shaping+interaction),
          micro:immediate[i]!+horizon*information};
      });
      const microIndex=best(values.map(v=>v.micro)),macroIndex=best(values.map(v=>v.macro));
      void macroIndex; // Preserve the R3 macro benchmark calculation without exposing another policy selector.
      const entropyIndex=best(values.map((v,i)=>v.allowed?v.entropy+1e-9*immediate[i]!:-Infinity));
      const certificate=decisionGame(columns,weights,random01);
      const chosen=certificate[mode];
      const mixed=certificate.strategy.filter(x=>x>1e-8).length>1;
      const reduction=Math.max(0,certificate.pureRisk-certificate.upper);
      robust.mixedDecisions+=Number(mixed);
      robust.strictImprovement+=Number(reduction>1e-8);
      robust.sumGuaranteedReduction+=reduction;
      robust.worstGap=Math.max(robust.worstGap,certificate.gap);
      robust.actualDifferentPure+=Number(chosen!==certificate.pure);
      robust.actualDifferentBayes+=Number(chosen!==certificate.bayes);
      if(mixed&&!firstMixed)firstMixed=certificate;
      if(!Number.isSafeInteger(chosen)||!values[chosen]?.allowed)throw Error('Choice is outside the modeled exploration budget.');
      const selected=candidates[chosen]!.action, terms=values[chosen]!;
      if(chosen!==greedyIndex){stats.interventions++;stats.modeledSpendChips+=terms.cost;creditChips-=terms.cost;}
      if(terms.cost>cap+1e-8||creditChips < -1e-8)stats.budgetViolations++;
      if(!identical(base,selected))stats.changedFromBase++;
      if(selected.type==='bet')stats.eligibleBets++;
      if(chosen!==microIndex)stats.changedByShaping++;
      if(chosen!==greedyIndex&&chosen===microIndex)stats.changedByInformation++;
      trace={actionType:selected.type,base:{...base},greedy:candidates[greedyIndex]!.action,selected:{...selected},
        micro:candidates[microIndex]!.action,entropy:candidates[entropyIndex]!.action,estimatedCostChips:terms.cost,
        capChips:cap,futureTerms:{information:terms.information,shaping:terms.shaping,interaction:terms.interaction,witnesses:terms.witnesses},
        decisionBank:bank.map(x=>({...x})),candidates:candidates.map((o,i)=>({action:o.action,immediate:immediate[i],...values[i]})),
        certificate, budgetAfter:creditChips,observedOwnResponses:stats.ownResponses,observedFieldResponses:stats.fieldResponses,
        equity,currentPressure:nowP};
      // Replace one past decision context, independently of the target's unseen cards and the outcome.
      if(previousEquity.length<8)previousEquity.push({equity,street});
      else{ previousEquity[replaceAt]={equity,street};replaceAt=(replaceAt+1)%8; }
      stats.maxStepMs=Math.max(stats.maxStepMs,performance.now()-started);
      return selected;
    },
    finish(actions:ReadonlyArray<LoggedAction>,handIndex:number,learnerSeat:number,targetSeat:number,seatCount=6):void{
      if(handIndex<=lastHand)return;
      if(!Number.isInteger(seatCount)||seatCount<2||seatCount>9)throw new RangeError('seatCount must be between 2 and 9');
      for(const action of actions)if(!Number.isInteger(action.seat)||action.seat<0||action.seat>=seatCount)throw new RangeError('Action seat is outside the table');
      lastHand=handIndex;
      // Exposure persists between opportunities, with a small decay across hands.
      let street='',pot=0, source=-1, ctx:Context|null=null;
      let ownDose=0,fieldDose=0,ownTrials=0,fieldTrials=0;
      const folded=new Set<number>(), paid=Array(seatCount).fill(0);
      for(const a of actions){
        if(a.street!==street){street=a.street;source=-1;ctx=null;paid.fill(0);}
        if(a.seat===targetSeat && ctx && source!==targetSeat && (a.type==='fold'||a.type==='call'||a.type==='raise')){
          const own=source===learnerSeat;
          updateObservation(a.type==='fold'?0:a.type==='call'?1:2,ctx,own);
          if(own){ownDose+=impulse(ctx.relativeSize);ownTrials++;}
          else{fieldDose+=impulse(ctx.relativeSize);fieldTrials++;}
          ctx=null;
        }
        if(a.type==='bet'||a.type==='raise'){
          const liveTarget=!folded.has(targetSeat);
          const inc=Math.max(0,a.to-Math.max(...paid));
          source=a.seat;
          ctx=liveTarget&&source!==targetSeat&&street!=='preflop' ? {
            relativeSize:clamp(inc/Math.max(1,pot),.06,3),street:streetIndex(street),
            multiway:seatCount-folded.size>2,pressure:source===learnerSeat?doseContrast(ownPressure,fieldPressure):0
          }:null;
        }
        if(a.type==='fold')folded.add(a.seat);
        paid[a.seat]=a.to;
        pot+=a.amount;
      }
      if(ownTrials){ownPressure=.80*ownPressure+.30*ownDose/ownTrials;stats.pressureSamples++;}
      if(fieldTrials)fieldPressure=.80*fieldPressure+.30*fieldDose/fieldTrials;
      ownPressure*=.988;fieldPressure*=.988;
    },
    publicTrace(){return trace===null?null:structuredClone(trace);},
    readStats(){return {...stats,...robust,firstMixed,creditChips,ownPressure,fieldPressure,modelCount,lastHand};}
  };
}
